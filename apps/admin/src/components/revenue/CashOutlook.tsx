'use client'

// 実際に使えるお金の目安（堂本さん専用）。monthly_bs は RLS でも本人だけが読める。
import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase'

type Balance = { month: string; code: string; name: string; amount: number }

const RESERVE_MONTHS = 3 // 確保しておく固定費の月数
const yen = (n: number) => Math.round(n).toLocaleString()

export function CashOutlook({ year, fixedCost, allocationTotal }: { year: number; fixedCost: number; allocationTotal: number }) {
  const [rows, setRows] = useState<Balance[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    let current = true
    setRows([])
    setError('')
    // 前年12月末（納税の仮置きに使う）から、選んだ年の12月まで
    createClient().from('monthly_bs').select('month, code, name, amount')
      .gte('month', `${year - 1}-12-01`).lte('month', `${year}-12-01`).order('code')
      .then(({ data, error }) => {
        if (!current) return
        if (error) setError('貸借対照表の取得に失敗しました')
        else setRows(data as Balance[])
      })
    return () => { current = false }
  }, [year])

  if (error) return <p className="text-sm text-rose-600">{error}</p>
  const month = rows.reduce((m, r) => (r.month > m && r.month >= `${year}-01-01` ? r.month : m), '')
  if (!month) return null

  const now = rows.filter(r => r.month === month)
  const pick = (match: (code: string) => boolean) => now.filter(r => match(r.code) && Number(r.amount) !== 0)
  const isTax = (c: string) => c === '2125' || c === '2136'
  const assets = pick(c => c.startsWith('111') || c === '1122' || c === '1154')
  const debts = pick(c => (c.startsWith('21') || c.startsWith('22')) && !isTax(c))
  // 納税の仮置きは、前年12月末の未払法人税等＋未払消費税等
  const taxReserve = rows.filter(r => r.month === `${year - 1}-12-01` && isTax(r.code))
    .reduce((s, r) => s + Number(r.amount), 0)
  const sum = (list: Balance[]) => list.reduce((s, r) => s + Number(r.amount), 0)
  const usable = sum(assets) - sum(debts) - taxReserve - fixedCost * RESERVE_MONTHS
  const gap = usable - allocationTotal
  const suspense = sum(pick(c => c === '1156'))

  const lines = [
    ...assets.map(r => ({ label: `＋ ${r.name}`, amount: Number(r.amount) })),
    ...debts.map(r => ({ label: `− ${r.name}`, amount: Number(r.amount) })),
    { label: '− 納税の仮置き（前年末の実績）', amount: taxReserve },
    { label: `− 固定費${RESERVE_MONTHS}か月分（役員報酬・法定福利費・地代家賃）`, amount: fixedCost * RESERVE_MONTHS },
  ]

  return (
    <div className="card p-4">
      <h3 className="font-semibold text-slate-900">実際に使えるお金の目安</h3>
      <p className="text-xs text-slate-500">{Number(month.slice(5, 7))}月末時点・堂本さんだけに表示</p>
      <p className={`mt-2 text-2xl font-bold ${usable < 0 ? 'text-rose-600' : 'text-slate-900'}`}>約 ¥{yen(usable)}</p>
      <table className="mt-3 w-full max-w-lg text-sm">
        <tbody>
          {lines.map(l => (
            <tr key={l.label} className="border-b border-slate-50">
              <td className="py-1.5 pr-4 text-slate-600">{l.label}</td>
              <td className="py-1.5 text-right">{yen(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={`mt-3 text-sm font-semibold ${gap < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
        利益の配分の合計との差：{gap < 0 ? '▼ ' : '+'}{yen(Math.abs(gap))}円
      </p>
      {suspense > 0 && <p className="mt-1 text-sm text-amber-700">⚠ 仮払金 {yen(suspense)}円が未精算です</p>}
      <p className="mt-2 text-xs text-slate-400">決算前の目安です。今年の実際の税額や、翌月以降の入金、外注費などの支払いは含みません。</p>
    </div>
  )
}
