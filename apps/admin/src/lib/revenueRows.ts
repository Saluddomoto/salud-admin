// 案件・売上台帳・月額契約から「売上行」を導出するロジック。
// /revenue（売上台帳・月次実績・売上予測）と ダッシュボードの売上サマリーの両方から使う
// 共通の計算元 — ここを分けて重複実装すると、画面ごとに数字がズレる原因になる。
import { addMonths, type DbProject, type DbRevenueEntry, type DbRecurringContract } from '@/lib/db'
import {
  matchRevenueCategoryFromSubsidyName, buildCategoryAcceptanceStats, resolveAcceptanceRate,
  businessLineOfCategory, categoryForDate, type RevenueBusinessLine,
} from '@/lib/revenueCategories'

export type Row = {
  id: string
  entry_date: string
  payer_name: string
  category: string
  amount_excl_tax: number
  status: 'confirmed' | 'forecast'
  payment_due_date: string | null
  payment_received_date: string | null
  memo: string | null
  source: 'manual' | 'project'
  projectId?: string
  // 手入力行（source: 'manual'）で customers と紐付けている場合のみ設定
  customerId?: string | null
  // 補助金案件由来の行のみ設定。基本料金／成功報酬の内訳を売上台帳で表示するために使う
  // （金額未定のカテゴリ平均額で暫定計上した申請中案件は内訳が出せないため未設定のまま）。
  baseFee?: number
  successFee?: number
  // 手入力行のみ設定。1件＝基本料金 or 成功報酬のどちらか（案件由来の内訳とは別の入力方法）。
  fee_type?: 'base_fee' | 'success_fee' | null
  // 手入力行のみ設定。売上明細1件に紐づく経費の内訳（任意）。
  expense_category?: string | null
  expense_amount?: number | null
  expense_vendor?: string | null
}

export function deriveProjectRows(projects: DbProject[]): Row[] {
  const rows: Row[] = []
  for (const p of projects) {
    const payer = p.customers?.company_name ?? '—'
    // 実績報告サポートの報酬（自由入力）。WEB制作と同じく、入金日があれば確定・なければ入金予定日で見込み。
    // 基本料金・成功報酬の行とは別の行として出す。
    if (p.support_items?.includes('実績報告サポート') && (p.support_fee ?? 0) > 0) {
      const supportDate = p.support_fee_received_date ?? p.support_fee_due_date
      if (supportDate) {
        rows.push({
          id: `project-support-${p.id}`,
          entry_date: supportDate,
          payer_name: payer,
          category: 'その他補助金',
          amount_excl_tax: p.support_fee!,
          status: p.support_fee_received_date ? 'confirmed' : 'forecast',
          payment_due_date: p.support_fee_due_date,
          payment_received_date: p.support_fee_received_date,
          memo: `実績報告サポート${p.support_fee_note ? `（${p.support_fee_note}）` : ''}`,
          source: 'project',
          projectId: p.id,
        })
      }
    }
    if (p.project_type === 'web') {
      if (p.web_fee_excl_tax == null) continue
      const date = p.payment_received_date ?? p.payment_due_date
      if (!date) continue
      rows.push({
        id: `project-${p.id}`,
        entry_date: date,
        payer_name: payer,
        category: 'HP制作',
        amount_excl_tax: p.web_fee_excl_tax,
        status: p.payment_received_date ? 'confirmed' : 'forecast',
        payment_due_date: p.payment_due_date,
        payment_received_date: p.payment_received_date,
        memo: null,
        source: 'project',
        projectId: p.id,
      })
    } else if (p.status === 'accepted') {
      const baseFee = p.base_fee ?? 0
      const successFee = (p.subsidy_amount ?? 0) * ((p.success_fee_rate ?? 0) / 100)
      const amount = baseFee + successFee
      const date = p.result_at ?? p.deadline
      if (amount <= 0 || !date) continue
      rows.push({
        id: `project-${p.id}`,
        entry_date: date,
        payer_name: payer,
        category: matchRevenueCategoryFromSubsidyName(p.subsidy_name ?? '')?.name ?? 'その他',
        amount_excl_tax: amount,
        status: 'confirmed',
        payment_due_date: null,
        payment_received_date: null,
        memo: null,
        source: 'project',
        projectId: p.id,
        baseFee,
        successFee,
      })
    } else if (p.status === 'submitted' || p.status === 'in_progress') {
      // 申請準備中・申請済みの案件は「採択されたらもらえる満額」を下書き（見込み）として台帳に出す。
      // 採択率での加重はしない（それは月次集計側の別枠 = derivePipelineForecastRows が担う。
      // in_progress/submitted はここで下書き行を出すぶん、そちらでは対象外にして二重計上を避ける）。
      //
      // 基本料金は契約時点で入金される実額なので、案件に「基本料金 入金日」が入っていれば
      // その分だけ確定行として切り出す（WEB案件のpayment_received_dateと同じ考え方）。
      // 成功報酬は採択が決まるまで金額も入金時期も不確定なので、常に見込み行として別出しする。
      // 基本料金・成功報酬とも未入力（契約条件が後決めのケース）なら、
      // カテゴリの平均単価（目標設定タブの単価）を1行の暫定額として出す。
      const cat = matchRevenueCategoryFromSubsidyName(p.subsidy_name ?? '')
      const baseFee = p.base_fee ?? 0
      const successFee = (p.subsidy_amount ?? p.applied_amount ?? 0) * ((p.success_fee_rate ?? 0) / 100)
      const stageLabel = p.status === 'submitted' ? '申請中' : '申請準備中'
      // 採択発表日が入力されていればその月に、無ければ申請期限の月に暫定計上する。
      const resultDate = p.result_at ?? p.deadline

      if (baseFee <= 0 && successFee <= 0) {
        const amount = matchRevenueCategoryFromSubsidyName(p.subsidy_name ?? '', resultDate)?.unitPrice ?? 0
        if (amount > 0 && resultDate) {
          rows.push({
            id: `project-${p.id}`,
            entry_date: resultDate,
            payer_name: payer,
            category: cat?.name ?? 'その他',
            amount_excl_tax: amount,
            status: 'forecast',
            payment_due_date: null,
            payment_received_date: null,
            memo: `${stageLabel}の下書き（金額未定・カテゴリ平均額で暫定計算）`,
            source: 'project',
            projectId: p.id,
          })
        }
        continue
      }

      if (baseFee > 0) {
        const baseDate = p.payment_received_date ?? p.payment_due_date ?? resultDate
        if (baseDate) {
          rows.push({
            id: `project-${p.id}-base`,
            entry_date: baseDate,
            payer_name: payer,
            category: cat?.name ?? 'その他',
            amount_excl_tax: baseFee,
            status: p.payment_received_date ? 'confirmed' : 'forecast',
            payment_due_date: p.payment_due_date,
            payment_received_date: p.payment_received_date,
            memo: p.payment_received_date ? '基本料金（入金済み）' : `${stageLabel}の下書き（基本料金）`,
            source: 'project',
            projectId: p.id,
            baseFee,
          })
        }
      }

      if (successFee > 0 && resultDate) {
        rows.push({
          id: `project-${p.id}-success`,
          entry_date: resultDate,
          payer_name: payer,
          category: cat?.name ?? 'その他',
          amount_excl_tax: successFee,
          status: 'forecast',
          payment_due_date: null,
          payment_received_date: null,
          memo: `${stageLabel}の下書き（成功報酬）`,
          source: 'project',
          projectId: p.id,
          successFee,
        })
      }
    }
  }
  return rows.map(r => ({ ...r, category: categoryForDate(r.category, r.entry_date) }))
}

// 補助金パイプライン(見込み、まだ申請準備にも入っていない案件)を
// カテゴリの採択率で加重し、売上予測(見込み)にのみ計上する。
// 実際の入金が発生したわけではないため売上台帳の一覧には出さない。
// 申請準備中(in_progress)・申請済み(submitted)はここでは扱わない — deriveProjectRows が
// 満額の下書き行として売上台帳に直接出すため、ここに含めると月次集計が二重計上になる。
//
// 申請額(applied_amount)はクライアントが国に申請する補助金額であり
// Saludの売上ではない。Saludの売上は「基本料金＋採択額×成功報酬率」
// (採択済み案件と同じ式)。採択前は採択額が未確定なので申請額を代用し、
// 成功報酬部分だけを採択率で加重する(基本料金は契約時に確定済みとみなし加重しない)。
//
// 加重に使う採択率は、/subsidies のカテゴリ別実績と同じ buildCategoryAcceptanceStats で
// 決定件数(採択+不採択)を数え、一定数貯まったカテゴリは実績値を、そうでなければ
// REVENUE_CATEGORIES の固定値(業界目安)を使う(resolveAcceptanceRate)。
// つまり案件の不採択が記録されるほど、そのカテゴリの見込み売上は実態に近づく。
export function derivePipelineForecastRows(projects: DbProject[], ledger: DbRevenueEntry[]): Row[] {
  const acceptanceStats = buildCategoryAcceptanceStats(projects, ledger)
  const rows: Row[] = []
  for (const p of projects) {
    if (p.project_type !== 'subsidy') continue
    if (p.status !== 'planning') continue
    const cat = matchRevenueCategoryFromSubsidyName(p.subsidy_name ?? '', p.result_at ?? p.deadline)
    if (!cat) continue
    const rate = resolveAcceptanceRate(cat.acceptanceRate, acceptanceStats.get(cat.name))
    if (!rate) continue
    const expectedSubsidyAmount = p.subsidy_amount ?? p.applied_amount ?? 0
    const successFeePortion = expectedSubsidyAmount * ((p.success_fee_rate ?? 0) / 100)
    const amount = Math.round((p.base_fee ?? 0) + successFeePortion * rate)
    const date = p.result_at ?? p.deadline
    if (amount <= 0 || !date) continue
    const isActual = rate !== cat.acceptanceRate
    rows.push({
      id: `pipeline-${p.id}`,
      entry_date: date,
      payer_name: p.customers?.company_name ?? '—',
      category: cat.name,
      amount_excl_tax: amount,
      status: 'forecast',
      payment_due_date: null,
      payment_received_date: null,
      memo: `パイプライン見込み（採択率${Math.round(rate * 100)}%${isActual ? '・実績値' : ''}で加重）`,
      source: 'project',
      projectId: p.id,
    })
  }
  return rows
}

// 月額契約は当月分までしか売上台帳(revenue_ledger)に反映しない(syncRecurringContracts)。
// 今後も継続する前提のものなので、来月〜表示中の年の12月までは
// 「見込み」として売上予測にのみ投影する(台帳には書き込まない)。
export function deriveFutureContractForecastRows(contracts: DbRecurringContract[], year: number): Row[] {
  const rows: Row[] = []
  const now = new Date()
  const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
  const yearEnd = `${year}-12-01`

  for (const c of contracts) {
    let cursor = c.last_generated_month ? addMonths(c.last_generated_month, 1) : c.start_month
    if (cursor <= thisMonth) cursor = addMonths(thisMonth, 1)
    const stop = c.end_month && c.end_month < yearEnd ? c.end_month : yearEnd

    while (cursor <= stop) {
      rows.push({
        id: `contract-forecast-${c.id}-${cursor}`,
        entry_date: cursor,
        payer_name: c.payer_name,
        category: c.category,
        amount_excl_tax: c.monthly_amount_excl_tax,
        status: 'forecast',
        payment_due_date: null,
        payment_received_date: null,
        memo: '月額契約の今後の見込み',
        source: 'project',
      })
      cursor = addMonths(cursor, 1)
    }
  }
  return rows
}

// 台帳(manual)＋案件由来の行を合わせた「売上台帳」全行（画面表示用のソートはしない）。
export function buildLedgerRows(manual: DbRevenueEntry[], projects: DbProject[]): Row[] {
  const manualRows: Row[] = manual.map(r => ({ ...r, category: categoryForDate(r.category, r.entry_date), source: 'manual' as const }))
  return [...manualRows, ...deriveProjectRows(projects)]
}

// 売上行を事業ライン（補助金事業／WEB事業／その他）別に合算する。
// ダッシュボードの売上管理カードや /revenue の事業別サマリーで、
// 「ウェブ売上」と「補助金事業の売上」を分けて見せるために使う共通集計。
export function sumRowsByBusinessLine(rows: Row[]): Record<RevenueBusinessLine, number> {
  const totals: Record<RevenueBusinessLine, number> = { subsidy: 0, web: 0, other: 0 }
  for (const r of rows) {
    totals[businessLineOfCategory(r.category)] += r.amount_excl_tax
  }
  return totals
}
