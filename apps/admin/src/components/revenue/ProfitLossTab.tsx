'use client'

// 会計事務所の「勘定科目残高推移表（損益計算書）」を月ごとに見るタブ。管理者のみ（monthly_pl の RLS）。
import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase'
import type { Row } from '@/lib/revenueRows'

type Entry = { month: string; code: string; name: string; amount: number; updated_at: string }

const num = (n: number) => (n === 0 ? '—' : Math.round(n).toLocaleString())
const total = (v: number[]) => v.reduce((a, b) => a + b, 0)

export function ProfitLossTab({ ledgerRows }: { ledgerRows: Row[] }) {
  const [year, setYear] = useState(new Date().getFullYear())
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [error, setError] = useState('')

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
            </table>
          </div>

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
