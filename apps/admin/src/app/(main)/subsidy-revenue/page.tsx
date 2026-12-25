'use client'

import { useEffect, useState } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'

type Item = { id: string; date: string; payer: string; category: string; amount: number; status: 'confirmed' | 'forecast' }
type Data = { categories: { name: string; target: number; targetCount: number; count: number; countWithForecast: number }[]; rows: Item[] }

const yen = (n: number) => `¥${Math.round(n).toLocaleString()}`
const sum = (items: Item[]) => items.reduce((s, r) => s + r.amount, 0)

export default function SubsidyRevenuePage() {
  const [year, setYear] = useState(new Date().getFullYear())
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let current = true
    setData(null)
    setError('')
    fetch(`/api/subsidy-revenue?year=${year}`)
      .then(async res => {
        const body = await res.json()
        if (!res.ok) throw new Error(body.error)
        if (current) setData(body)
      })
      .catch(e => { if (current) setError(e.message || 'データの取得に失敗しました') })
    return () => { current = false }
  }, [year])

  const rows = data?.rows ?? []
  const confirmed = rows.filter(r => r.status === 'confirmed')
  const target = (data?.categories ?? []).reduce((s, c) => s + c.target, 0)
  const months = Array.from({ length: 12 }, (_, i) => sum(confirmed.filter(r => Number(r.date.slice(5, 7)) === i + 1)))
  const max = Math.max(...months, 1)
  const countOf = (key: 'count' | 'countWithForecast' | 'targetCount') => (data?.categories ?? []).reduce((s, c) => s + c[key], 0)

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6">
      <PageHeader title="補助金事業の売上" description="閲覧専用（税抜）" />
      <div className="flex items-center gap-3">
        <button className="btn-secondary text-sm" onClick={() => setYear(y => y - 1)}>← {year - 1}年</button>
        <span className="text-sm font-semibold text-slate-700">{year}年</span>
        <button className="btn-secondary text-sm" onClick={() => setYear(y => y + 1)}>{year + 1}年 →</button>
      </div>

      {error && <p className="text-sm text-rose-600">{error}</p>}
      {!error && !data && <p className="text-sm text-slate-400">読み込み中…</p>}

      {data && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="card p-4"><p className="text-xs text-slate-400">確定</p><p className="mt-1 text-2xl font-bold text-emerald-600">{yen(sum(confirmed))}</p></div>
            <div className="card p-4"><p className="text-xs text-slate-400">確定＋見込み</p><p className="mt-1 text-2xl font-bold text-amber-600">{yen(sum(rows))}</p></div>
            <div className="card p-4"><p className="text-xs text-slate-400">年間目標</p><p className="mt-1 text-2xl font-bold text-slate-900">{yen(target)}</p></div>
          </div>

          <div className="card overflow-x-auto p-4">
            <h3 className="mb-1 font-semibold text-slate-900">件数</h3>
            <p className="mb-3 text-xs text-slate-500">その年に売上のある顧客数です。基本料金と成功報酬が別の明細でも1件、実績報告サポートのみは数えません。</p>
            <table className="w-full whitespace-nowrap text-sm">
              <thead><tr className="border-b border-slate-100 text-xs text-slate-400">
                <th className="py-2 text-left">カテゴリ</th><th className="py-2 text-right">確定</th><th className="py-2 text-right">確定＋見込み</th>
                <th className="py-2 text-right">目標</th><th className="py-2 text-right">達成率（確定）</th>
              </tr></thead>
              <tbody>
                {[...data.categories, { name: '合計', count: countOf('count'), countWithForecast: countOf('countWithForecast'), targetCount: countOf('targetCount') }].map(c => (
                  <tr key={c.name} className={`border-b border-slate-50 ${c.name === '合計' ? 'font-semibold text-slate-900' : ''}`}>
                    <td className="py-2">{c.name}</td>
                    <td className="py-2 text-right">{c.count}件</td>
                    <td className="py-2 text-right">{c.countWithForecast}件</td>
                    <td className="py-2 text-right">{c.targetCount ? `${c.targetCount}件` : '—'}</td>
                    <td className="py-2 text-right">{c.targetCount ? `${Math.round(c.count / c.targetCount * 100)}%` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card overflow-x-auto p-4">
            <h3 className="mb-3 font-semibold text-slate-900">カテゴリ別の金額</h3>
            <table className="w-full whitespace-nowrap text-sm">
              <thead><tr className="border-b border-slate-100 text-xs text-slate-400">
                <th className="py-2 text-left">カテゴリ</th><th className="py-2 text-right">確定</th><th className="py-2 text-right">確定＋見込み</th>
                <th className="py-2 text-right">目標</th><th className="py-2 text-right">達成率（確定）</th>
              </tr></thead>
              <tbody>
                {data.categories.map(c => {
                  const own = rows.filter(r => r.category === c.name)
                  const done = sum(own.filter(r => r.status === 'confirmed'))
                  return (
                    <tr key={c.name} className="border-b border-slate-50">
                      <td className="py-2">{c.name}</td>
                      <td className="py-2 text-right">{yen(done)}</td>
                      <td className="py-2 text-right">{yen(sum(own))}</td>
                      <td className="py-2 text-right">{c.target ? yen(c.target) : '—'}</td>
                      <td className="py-2 text-right">{c.target ? `${Math.round(done / c.target * 100)}%` : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="card p-4">
            <h3 className="mb-3 font-semibold text-slate-900">月別（確定）</h3>
            <div className="flex items-end gap-1 sm:gap-2">
              {months.map((v, i) => (
                <div key={i} className="flex flex-1 flex-col items-center justify-end text-[10px] text-slate-500">
                  <span>{v ? `${Math.round(v / 10_000)}万` : ''}</span>
                  <div className="w-full rounded-t bg-brand-600" style={{ height: `${(v / max) * 140}px` }} />
                  <span>{i + 1}月</span>
                </div>
              ))}
            </div>
          </div>

          <h3 className="font-semibold text-slate-900">明細（{rows.length}件）</h3>
          {[...data.categories.map(c => c.name), ...new Set(rows.map(r => r.category))]
            .filter((name, i, all) => all.indexOf(name) === i)
            .map(name => {
              const own = rows.filter(r => r.category === name)
              if (!own.length) return null
              return (
                <div key={name} className="card overflow-x-auto p-4">
                  <h4 className="mb-3 font-semibold text-slate-900">
                    {name}
                    <span className="ml-2 text-xs font-normal text-slate-500">
                      明細{own.length}件・確定 {yen(sum(own.filter(r => r.status === 'confirmed')))}・確定＋見込み {yen(sum(own))}
                    </span>
                  </h4>
                  <table className="w-full table-fixed whitespace-nowrap text-sm">
                    <thead><tr className="border-b border-slate-100 text-xs text-slate-400">
                      <th className="w-28 py-2 text-left">日付</th><th className="py-2 text-left">顧客</th>
                      <th className="w-32 py-2 text-right">金額</th><th className="w-20 py-2 pl-3 text-left">区分</th>
                    </tr></thead>
                    <tbody>
                      {own.map(r => (
                        <tr key={r.id} className="border-b border-slate-50">
                          <td className="py-2 pr-3">{r.date}</td>
                          <td className="truncate py-2 pr-3">{r.payer}</td>
                          <td className="py-2 text-right">{yen(r.amount)}</td>
                          <td className="py-2 pl-3">{r.status === 'confirmed' ? '確定' : '見込み'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            })}
        </>
      )}
    </div>
  )
}
