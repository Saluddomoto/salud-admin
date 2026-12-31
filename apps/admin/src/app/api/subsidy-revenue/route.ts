import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { createAdminClient } from '@/lib/supabase-admin'
import { buildLedgerRows, deriveProjectRows, type Row } from '@/lib/revenueRows'
import {
  annualTargetAmount, businessLineOfCategory, categoriesForYear,
  categoryForDate, matchRevenueCategoryFromSubsidyName,
} from '@/lib/revenueCategories'
import { SUBSIDY_REVENUE_VIEWER_IDS } from '@/lib/subsidyViewers'
import { SUBSIDY_PLANS } from '@/lib/subsidyPlan'

export const dynamic = 'force-dynamic'

// 補助金事業の売上だけを返す。売上台帳は管理者しか読めないため、ここで本人確認をしてから
// サーバー側で読み、補助金事業の行の限られた項目だけを渡す（経費・メモ・他事業は渡さない）。
export async function GET(req: Request) {
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const { data: me } = await supabase.from('profiles').select('role, is_active').eq('id', user.id).single()
  const allowed = me?.is_active && (me.role === 'admin' || SUBSIDY_REVENUE_VIEWER_IDS.includes(user.id))
  if (!allowed) return NextResponse.json({ error: '閲覧権限がありません' }, { status: 403 })

  const year = Number(new URL(req.url).searchParams.get('year')) || new Date().getFullYear()
  const admin = createAdminClient()
  const [ledger, projects, targets] = await Promise.all([
    admin.from('revenue_ledger').select('*'),
    admin.from('projects').select('*, customers(company_name)'),
    admin.from('revenue_category_targets').select('category, target_count, unit_price, is_monthly').eq('year', year),
  ])
  if (ledger.error || projects.error || targets.error) {
    return NextResponse.json({ error: 'データの取得に失敗しました' }, { status: 500 })
  }

  const rows: Row[] = buildLedgerRows(ledger.data, projects.data).filter(r => r.entry_date?.startsWith(`${year}-`) && businessLineOfCategory(r.category) === 'subsidy')

  // 件数は売上管理の「目標件数と実数」と同じ数え方: 売上のある顧客数（基本料金と成功報酬が別でも1件）。
  // 実績報告サポートのみの売上は数えない。
  const reportSupportIds = new Set(
    projects.data.filter(p => (p.subsidy_name ?? '').includes('実績報告')).map(p => p.id))
  const normalize = (name: string) => name.replace(/[\s　]|カ[）】)]|株式会社|\(株\)|（株）/g, '')
  const countCustomers = (items: Row[]) => new Set(items
    .filter(r => !(r.projectId && reportSupportIds.has(r.projectId))
      && !(r.memo ?? '').includes('実績報告') && !r.id.startsWith('project-support-'))
    .map(r => normalize(r.payer_name ?? '') || r.id)).size

  const categories = categoriesForYear(year)
    .filter(c => c.businessLine === 'subsidy')
    .map(c => {
      const o = targets.data.find(t => t.category === c.name)
      const current = o
        ? { ...c, annualTargetCount: Number(o.target_count), unitPrice: Number(o.unit_price), isMonthly: o.is_monthly }
        : c
      const target = annualTargetAmount(current)
      const plan = SUBSIDY_PLANS[year]?.[c.name]
      // 固め・市場の採択率での金額も、単価は目標設定の値を使う
      const amountOf = (count: number) => annualTargetAmount({ ...current, annualTargetCount: count })
      const byMarket = (i: 0 | 1) => plan?.apply && plan.market
        ? Math.round(plan.apply[i] * plan.market.rate)
        : i === 0 ? plan?.floorCount ?? 0 : current.annualTargetCount
      const own = rows.filter(r => r.category === c.name)
      return {
        name: c.name, target,
        plan: plan && {
          ...plan,
          floor: amountOf(plan.floorCount),
          marketFloorCount: byMarket(0), marketFloor: amountOf(byMarket(0)),
          marketMaxCount: byMarket(1), marketMax: amountOf(byMarket(1)),
        },
        targetCount: o ? Number(o.target_count) : c.annualTargetCount,
        count: countCustomers(own.filter(r => r.status === 'confirmed')),
        countWithForecast: countCustomers(own),
      }
    })

  // 申請件数・採択件数は案件から数える。年は申請の締切日（未入力なら登録日）の年。
  // 申請準備中・見込み・失注、融資サポート、実績報告サポートだけの案件は数えない。
  const appliedProjects = projects.data.filter(p => {
    const name: string = p.subsidy_name ?? ''
    const reportOnly = p.support_items?.includes('実績報告サポート') && !p.applied_amount && !p.base_fee
    return p.project_type !== 'web' && ['submitted', 'accepted', 'rejected', 'completed'].includes(p.status)
      && !name.includes('実績報告') && !name.includes('融資') && !reportOnly
      && String(p.deadline ?? p.created_at).startsWith(`${year}-`)
  })
  const applied = appliedProjects.map(p => ({
    status: p.status as string,
    month: Number(String(p.deadline ?? p.created_at).slice(5, 7)),
    category: categoryForDate(matchRevenueCategoryFromSubsidyName(p.subsidy_name ?? '')?.name ?? 'その他', p.deadline ?? p.created_at),
  }))
  // この年に申請した分のうち、まだ年内の確定になっていない額（申請した年の表示に含める）。
  // 結果待ちは採択された場合の見込み、翌年以降に確定した分は確定として返す。
  const waitingIds = new Set(appliedProjects.filter(p => p.status === 'submitted').map(p => p.id))
  const pending = deriveProjectRows(appliedProjects)
    .filter(r => businessLineOfCategory(r.category) === 'subsidy'
      && (r.status === 'forecast' ? waitingIds.has(r.projectId) : r.entry_date > `${year}-12-31`))
    .map(r => ({ category: r.category, amount: Number(r.amount_excl_tax), status: r.status }))
  const tally = (items: typeof applied) => ({
    applied: items.length,
    accepted: items.filter(a => a.status === 'accepted' || a.status === 'completed').length,
    rejected: items.filter(a => a.status === 'rejected').length,
    waiting: items.filter(a => a.status === 'submitted').length,
  })
  const applications = {
    total: tally(applied),
    categories: [...new Set(applied.map(a => a.category))]
      .map(name => ({ name, ...tally(applied.filter(a => a.category === name)) }))
      .sort((a, b) => b.applied - a.applied),
  }

  // 4か月ごとの進捗確認用。件数の数え方は年間の表と同じ（期間内に売上のある顧客数）。
  const periods = [1, 5, 9].map(from => {
    const inPeriod = (month: number) => month >= from && month < from + 4
    const own = rows.filter(r => inPeriod(Number(r.entry_date.slice(5, 7))))
    return {
      from, to: from + 3,
      count: countCustomers(own.filter(r => r.status === 'confirmed')),
      countWithForecast: countCustomers(own),
      applications: tally(applied.filter(a => inPeriod(a.month))),
    }
  })

  return NextResponse.json({
    periods,
    applications,
    pending,
    // 推移グラフ用（顧客名などは含めない）
    applied: applied.map(a => ({ month: a.month, category: a.category, status: a.status })),
    categories,
    rows: rows
      .map(r => ({
        id: r.id, date: r.entry_date, payer: r.payer_name, category: r.category,
        amount: Number(r.amount_excl_tax), status: r.status,
      }))
      .sort((a, b) => b.date.localeCompare(a.date)),
  })
}
