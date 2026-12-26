'use client'

// 会計事務所の「勘定科目残高推移表（損益計算書）」を月ごとに見るタブ。管理者のみ（monthly_pl の RLS）。
import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase'
import type { Row } from '@/lib/revenueRows'
import { CashOutlook } from './CashOutlook'

type Entry = { month: string; code: string; name: string; amount: number; updated_at: string }

const num = (n: number) => (n === 0 ? '—' : Math.round(n).toLocaleString())
const total = (v: number[]) => v.reduce((a, b) => a + b, 0)
const KPI_TARGET = 30 // 営業利益 ÷ 粗利 × 100 の目標（%以上）
const OWNER_ID = '488407d5-a0d2-4c49-a4ac-93fac2bbaab8' // 堂本さん。比率・配分・使えるお金はこの人だけに表示

export function ProfitLossTab({ ledgerRows }: { ledgerRows: Row[] }) {
  const [year, setYear] = useState(new Date().getFullYear())
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [error, setError] = useState('')
  const [isOwner, setIsOwner] = useState(false)

  useEffect(() => {
    createClient().auth.getUser().then(({ data }) => setIsOwner(data.user?.id === OWNER_ID))
  }, [])

  useEffect(() => {
    let current = true
    setEntries(null)
    setError('')
    createClient().from('monthly_pl').select('month, code, name, amount, updated_at')
      .gte('month', `${year}-01-01`).lte('month', `${year}-12-01`).order('code')
      .then(({ data, error }) => {
        if (!current) return
        if (error) setError('損益データの取得に失敗しました')
        else setEntries(data as Entry[])
      })
    return () => { current = false }
  }, [year])

  const list = entries ?? []
  const lastMonth = list.reduce((m, e) => Math.max(m, Number(e.month.slice(5, 7))), 0)
  const months = Array.from({ length: lastMonth }, (_, i) => i)
  const series = (match: (code: string) => boolean) =>
    months.map(i => total(list.filter(e => match(e.code) && Number(e.month.slice(5, 7)) === i + 1).map(e => Number(e.amount))))
  const minus = (a: number[], b: number[]) => a.map((v, i) => v - (b[i] ?? 0))
  const plus = (a: number[], b: number[]) => a.map((v, i) => v + (b[i] ?? 0))

  const sales = series(c => c.startsWith('4'))
  const cost = series(c => c.startsWith('5'))
  const sga = series(c => c.startsWith('6'))
  const gross = minus(sales, cost)
  const operating = minus(gross, sga)
  const ordinary = minus(plus(operating, series(c => c.startsWith('71'))), series(c => c.startsWith('75')))
  const net = minus(ordinary, series(c => c.startsWith('83')))
  const ledger = months.map(i => total(ledgerRows
    .filter(r => r.status === 'confirmed' && r.entry_date?.startsWith(`${year}-${String(i + 1).padStart(2, '0')}`))
    .map(r => Number(r.amount_excl_tax))))

  const accounts = [...new Map(list.map(e => [e.code, e.name])).entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))
  const detail = (prefix: string) => accounts.filter(([code]) => code.startsWith(prefix))
    .map(([code, name]) => ({ label: name, values: series(c => c === code), strong: false }))
  const lines = [
    { label: '売上高', values: sales, strong: true },
    ...detail('5'),
    { label: '売上総利益', values: gross, strong: true },
    ...detail('6'),
    { label: '販売費及び一般管理費 計', values: sga, strong: true },
    { label: '営業利益', values: operating, strong: true },
    ...detail('7'),
    { label: '経常利益', values: ordinary, strong: true },
    ...detail('8'),
    { label: '当期純利益', values: net, strong: true },
  ]
  const updated = list.reduce((m, e) => (e.updated_at > m ? e.updated_at : m), '')
  // 累計の 営業利益 ÷ 粗利（売上総利益）× 100。粗利が0以下なら比率が意味を持たないので出さない
  const ratio = (op: number, gp: number) => (gp > 0 ? Math.round((op / gp) * 1000) / 10 : null)
  const kpi = ratio(total(operating), total(gross))
  // 前月比は、前月までの累計との差（ポイント）
  const prev = ratio(total(operating.slice(0, -1)), total(gross.slice(0, -1)))
  const diff = kpi !== null && prev !== null ? Math.round((kpi - prev) * 10) / 10 : null
  // 営業利益のうち、目標の30%（粗利×30%）を超えた分を使えるお金とみなす。下回る場合はマイナス（不足額）
  const surplus = total(operating) - Math.ceil(total(gross) * KPI_TARGET / 100)
  // 累計の経常利益（税引前）の配分モデル。赤字なら配分しない。端数は内部留保に寄せて合計を経常利益に一致させる
  const profit = Math.max(total(ordinary), 0)
  const share30 = Math.floor(profit * 0.3)
  const allocation = [
    { label: '人件費・人材還元', rate: 30, amount: share30 },
    { label: '未来への投資', rate: 30, amount: share30 },
    { label: '税金', rate: 30, amount: share30 },
    { label: '内部留保', rate: 10, amount: profit - share30 * 3 },
  ]

  // 毎月の固定費（役員報酬・法定福利費・地代家賃）は直近の月の実績
  const fixedCost = series(c => c === '6211' || c === '6312' || c === '6215')[lastMonth - 1] ?? 0

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-secondary text-sm" onClick={() => setYear(y => y - 1)}>← {year - 1}年</button>
        <span className="text-sm font-semibold text-slate-700">{year}年</span>
        <button className="btn-secondary text-sm" onClick={() => setYear(y => y + 1)}>{year + 1}年 →</button>
        {updated && <span className="text-xs text-slate-400">{lastMonth}月分まで・最終登録 {new Date(updated).toLocaleDateString('ja-JP')}</span>}
      </div>

      {error && <p className="text-sm text-rose-600">{error}</p>}
      {!error && !entries && <p className="text-sm text-slate-400">読み込み中…</p>}
      {entries && !list.length && <p className="text-sm text-slate-400">{year}年の損益データは未登録です。</p>}

      {list.length > 0 && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[['売上高', sales], ['売上総利益', gross], ['営業利益', operating], ['経常利益', ordinary]].map(([label, v]) => (
              <div key={label as string} className="card p-4">
                <p className="text-xs text-slate-400">{label as string}（累計）</p>
                <p className="mt-1 text-xl font-bold text-slate-900">¥{total(v as number[]).toLocaleString()}</p>
              </div>
            ))}
          </div>

          <div className="card overflow-x-auto p-4">
            <table className="w-full whitespace-nowrap text-sm">
              <thead><tr className="border-b border-slate-200 text-xs text-slate-400">
                <th className="sticky left-0 bg-white py-2 pr-4 text-left">勘定科目</th>
                {months.map(i => <th key={i} className="px-2 py-2 text-right">{i + 1}月</th>)}
                <th className="px-2 py-2 text-right">累計</th>
              </tr></thead>
              <tbody>
                {lines.map(line => (
                  <tr key={line.label} className={`border-b border-slate-50 ${line.strong ? 'bg-slate-50 font-semibold text-slate-900' : 'text-slate-600'}`}>
                    <td className={`sticky left-0 py-1.5 pr-4 ${line.strong ? 'bg-slate-50' : 'bg-white pl-3'}`}>{line.label}</td>
                    {line.values.map((v, i) => <td key={i} className={`px-2 py-1.5 text-right ${v < 0 ? 'text-rose-600' : ''}`}>{num(v)}</td>)}
                    <td className={`px-2 py-1.5 text-right ${total(line.values) < 0 ? 'text-rose-600' : ''}`}>{num(total(line.values))}</td>
                  </tr>
                ))}
              </tbody>
              {isOwner && <tfoot>
                <tr className="border-t-2 border-slate-300 bg-slate-50 font-semibold text-slate-900">
                  <td className="sticky left-0 bg-slate-50 py-2 pr-4">営業利益 ÷ 粗利 × 100<span className="ml-1 text-xs font-normal text-slate-500">（目標{KPI_TARGET}%以上）</span></td>
                  {months.length > 0 && <td colSpan={months.length} />}
                  <td className={`px-2 py-2 text-right ${kpi !== null && kpi >= KPI_TARGET ? 'text-emerald-700' : 'bg-rose-50 text-rose-600'}`}>
                    {kpi === null ? '▼ 粗利なし' : `${kpi >= KPI_TARGET ? '○' : '▼'} ${kpi.toFixed(1)}%`}
                    {diff !== null && (
                      <span className={`block text-xs font-normal ${diff < 0 ? 'text-rose-600' : 'text-slate-500'}`}>
                        前月比 {diff > 0 ? '+' : diff < 0 ? '−' : '±'}{Math.abs(diff).toFixed(1)}pt
                      </span>
                    )}
                  </td>
                </tr>
                {kpi !== null && (
                  <tr className="border-t border-slate-200 bg-slate-50 font-semibold text-slate-900">
                    <td className="sticky left-0 bg-slate-50 py-2 pr-4">{KPI_TARGET}%を超えて使えるお金<span className="ml-1 text-xs font-normal text-slate-500">（営業利益 − 粗利×{KPI_TARGET}%・減価償却と税金を引く前）</span></td>
                    {months.length > 0 && <td colSpan={months.length} />}
                    <td className={`px-2 py-2 text-right ${surplus < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{num(surplus)}</td>
                  </tr>
                )}
                <tr className="border-t border-slate-200 text-xs text-slate-500">
                  <td className="sticky left-0 bg-white pt-3 pb-1 pr-4 font-semibold" colSpan={1}>利益の配分モデル（累計の経常利益）</td>
                  <td colSpan={months.length + 1} />
                </tr>
                {allocation.map(a => (
                  <tr key={a.label} className="border-b border-slate-50 text-slate-700">
                    <td className="sticky left-0 bg-white py-1.5 pl-3 pr-4">{a.label}（{a.rate}%）</td>
                    {months.length > 0 && <td colSpan={months.length} />}
                    <td className="px-2 py-1.5 text-right font-semibold">{num(a.amount)}</td>
                  </tr>
                ))}
              </tfoot>}
            </table>
          </div>

          {isOwner && <CashOutlook year={year} fixedCost={fixedCost} allocationTotal={profit} />}

          <div className="card overflow-x-auto p-4">
            <h3 className="mb-1 font-semibold text-slate-900">会計の売上高と売上台帳の比較</h3>
            <p className="mb-3 text-xs text-slate-500">台帳は確定分のみ。計上する月の違いなどで差が出ます。</p>
            <table className="w-full whitespace-nowrap text-sm">
              <thead><tr className="border-b border-slate-200 text-xs text-slate-400">
                <th className="py-2 text-left" />
                {months.map(i => <th key={i} className="px-2 py-2 text-right">{i + 1}月</th>)}
                <th className="px-2 py-2 text-right">累計</th>
              </tr></thead>
              <tbody>
                {[['会計（損益計算書）', sales], ['売上台帳', ledger], ['差額（会計−台帳）', minus(sales, ledger)]].map(([label, v]) => (
                  <tr key={label as string} className="border-b border-slate-50">
                    <td className="py-1.5 pr-4">{label as string}</td>
                    {(v as number[]).map((x, i) => <td key={i} className={`px-2 py-1.5 text-right ${x < 0 ? 'text-rose-600' : ''}`}>{num(x)}</td>)}
                    <td className={`px-2 py-1.5 text-right font-semibold ${total(v as number[]) < 0 ? 'text-rose-600' : ''}`}>{num(total(v as number[]))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
