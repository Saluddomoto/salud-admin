import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { createAdminClient } from '@/lib/supabase-admin'
import { buildLedgerRows, derivePipelineForecastRows, type Row } from '@/lib/revenueRows'
import { annualTargetAmount, businessLineOfCategory, categoriesForYear } from '@/lib/revenueCategories'
import { SUBSIDY_REVENUE_VIEWER_IDS } from '@/lib/subsidyViewers'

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

  const rows: Row[] = [
    ...buildLedgerRows(ledger.data, projects.data),
    ...derivePipelineForecastRows(projects.data, ledger.data),
  ].filter(r => r.entry_date?.startsWith(`${year}-`) && businessLineOfCategory(r.category) === 'subsidy')

  const categories = categoriesForYear(year)
    .filter(c => c.businessLine === 'subsidy')
    .map(c => {
      const o = targets.data.find(t => t.category === c.name)
      const target = annualTargetAmount(o
        ? { ...c, annualTargetCount: Number(o.target_count), unitPrice: Number(o.unit_price), isMonthly: o.is_monthly }
        : c)
      return { name: c.name, target }
    })

  return NextResponse.json({
    categories,
    rows: rows
      .map(r => ({
        id: r.id, date: r.entry_date, payer: r.payer_name, category: r.category,
        amount: Number(r.amount_excl_tax), status: r.status,
      }))
      .sort((a, b) => b.date.localeCompare(a.date)),
  })
}
