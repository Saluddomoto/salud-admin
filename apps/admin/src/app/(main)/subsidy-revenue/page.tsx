'use client'

import { useEffect, useState } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { TargetTrend } from '@/components/subsidy/TargetTrend'
import { PendingOutlook } from '@/components/subsidy/PendingOutlook'

type Item = { id: string; date: string; payer: string; category: string; amount: number; status: 'confirmed' | 'forecast' }
type Tally = { applied: number; accepted: number; rejected: number; waiting: number }
type Period = { from: number; to: number; count: number; countWithForecast: number; applications: Tally }
type Plan = {
  apply?: [number, number]; rate?: number; market?: { rate: number; source: string }
  floorCount: number; floor: number; marketFloorCount: number; marketFloor: number; marketMaxCount: number; marketMax: number
}
type Data = { applied: { month: number; category: string; status: string }[]; periods: Period[]; applications: { total: Tally; categories: (Tally & { name: string })[] }; pending: { category: string; amount: number; status: 'confirmed' | 'forecast' }[]; categories: { name: string; plan?: Plan; target: number; targetCount: number; count: number; countWithForecast: number }[]; rows: Item[] }

const yen = (n: number) => `¥${Math.round(n).toLocaleString()}`
const man = (n: number) => `${Math.round(n / 10_000).toLocaleString()}万円`
const pct = (n?: number) => (n ? `${Math.round(n * 1000) / 10}%` : '—')
const sum = (items: Item[]) => items.reduce((s, r) => s + r.amount, 0)
// 採択率は結果が出た案件（採択＋不採択）に対する割合。結果待ちは含めない
const rate = (t: Tally) => (t.accepted + t.rejected ? `${Math.round(t.accepted / (t.accepted + t.rejected) * 100)}%` : '—')

export default function SubsidyRevenuePage() {
  const [year, setYear] = useState(new Date().getFullYear())
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [view, setView] = useState<'list' | 'category' | 'period'>('list')
  const [filter, setFilter] = useState('')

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
  // 固め・市場の目標がある年（2027年〜）は二段階で表示する
  const planned = (data?.categories ?? []).filter(c => c.plan)
  const tiered = planned.length > 0
  const planSum = (key: 'floor' | 'floorCount' | 'marketFloor' | 'marketMax' | 'marketFloorCount' | 'marketMaxCount') => planned.reduce((s, c) => s + c.plan![key], 0)
  const floor = planSum('floor')
  const months = Array.from({ length: 12 }, (_, i) => sum(confirmed.filter(r => Number(r.date.slice(5, 7)) === i + 1)))
  const max = Math.max(...months, 1)
  const names = [...new Set([...(data?.categories ?? []).map(c => c.name), ...rows.map(r => r.category)])]
  // 年を切り替えてカテゴリが無くなった場合は「すべて」に戻す
  const selected = names.includes(filter) ? filter : ''
  const listed = selected ? rows.filter(r => r.category === selected) : rows
  const countOf = (key: 'count' | 'countWithForecast' | 'targetCount') => (data?.categories ?? []).reduce((s, c) => s + c[key], 0)

  // 4か月ごとの目標は年間目標を3等分。累計は1月からその期間の終わりまで。
  const inRange = (r: Item, from: number, to: number) => Number(r.date.slice(5, 7)) >= from && Number(r.date.slice(5, 7)) <= to
  const percent = (value: number, goal: number) => (goal ? `${Math.round(value / goal * 100)}%` : '—')
  const now = new Date()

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
            <div className="card p-4"><p className="text-xs text-slate-400">年間目標{tiered && '（固め／最大）'}</p><p className="mt-1 text-2xl font-bold text-slate-900">{tiered ? `${man(floor)}／${man(target)}` : yen(target)}</p></div>
          </div>

          {tiered && (
            <div className="card overflow-x-auto p-4">
              <h3 className="mb-3 font-semibold text-slate-900">{year}年の目標の進み具合（確定）</h3>
              <div className="relative h-3 rounded-full bg-slate-100">
                <div className="h-3 rounded-full bg-brand-600" style={{ width: `${target ? Math.min(sum(confirmed) / target, 1) * 100 : 0}%` }} />
                <div className="absolute -top-1 h-5 w-0.5 bg-amber-600" style={{ left: `${target ? floor / target * 100 : 0}%` }} />
              </div>
              <p className="mt-2 text-sm text-slate-600">
                固め {yen(floor)}まで <b>{percent(sum(confirmed), floor)}</b>（あと{yen(Math.max(floor - sum(confirmed), 0))}）／最大 {yen(target)}まで <b>{percent(sum(confirmed), target)}</b>（あと{yen(Math.max(target - sum(confirmed), 0))}）
              </p>

              <h3 className="mb-1 mt-5 font-semibold text-slate-900">目標の内訳と市場の採択率</h3>
              <p className="mb-3 text-xs text-slate-500">年3回の公募を想定しています。目標は「設定」の採択率で立て、「市場」は最新の公表採択率で計算した参考値です。年末の公募分は入金が翌年になる見込みです。</p>
              <table className="w-full whitespace-nowrap text-sm">
                <thead><tr className="border-b border-slate-100 text-xs text-slate-400">
                  <th className="py-2 text-left">カテゴリ</th><th className="py-2 text-right">申請件数<br />固め／最大</th><th className="py-2 text-right">採択率<br />設定／市場</th>
                  <th className="py-2 text-right">固め<br />設定</th><th className="py-2 text-right">固め<br />市場</th><th className="py-2 text-right">最大<br />設定</th><th className="py-2 text-right">最大<br />市場</th>
                </tr></thead>
                <tbody>
                  {planned.map(c => (
                    <tr key={c.name} className="border-b border-slate-50">
                      <td className="py-2">{c.name}</td>
                      <td className="py-2 text-right">{c.plan!.apply ? `${c.plan!.apply[0]}／${c.plan!.apply[1]}件` : '—'}</td>
                      <td className="py-2 text-right">{pct(c.plan!.rate)}／{pct(c.plan!.market?.rate)}</td>
                      {[[c.plan!.floorCount, c.plan!.floor], [c.plan!.marketFloorCount, c.plan!.marketFloor], [c.targetCount, c.target], [c.plan!.marketMaxCount, c.plan!.marketMax]].map(([count, amount], i) => (
                        <td key={i} className="py-2 text-right">{man(amount!)}<span className="block text-xs text-slate-400">{count}件</span></td>
                      ))}
                    </tr>
                  ))}
                  <tr className="font-semibold text-slate-900">
                    <td className="py-2">合計</td><td /><td />
                    {[[planSum('floorCount'), floor], [planSum('marketFloorCount'), planSum('marketFloor')], [countOf('targetCount'), target], [planSum('marketMaxCount'), planSum('marketMax')]].map(([count, amount], i) => (
                      <td key={i} className="py-2 text-right">{man(amount!)}<span className="block text-xs font-normal text-slate-400">{count}件</span></td>
                    ))}
                  </tr>
                </tbody>
              </table>
              <p className="mt-2 text-xs text-slate-400">
                市場の採択率：{planned.filter(c => c.plan!.market).map(c => `${c.name}は${c.plan!.market!.source}`).join('、')}
              </p>
            </div>
          )}

          {data.pending.length > 0 && <PendingOutlook year={year} rows={rows} pending={data.pending} applied={data.applied} categories={data.categories} />}

          <TargetTrend year={year} rows={rows} applied={data.applied} categories={data.categories} />

          <div className="card overflow-x-auto p-4">
            <h3 className="mb-1 font-semibold text-slate-900">申請件数・採択件数</h3>
            <p className="mb-3 text-xs text-slate-500">申請の締切日が{year}年の案件です。採択率は結果が出た案件で計算します。</p>
            <table className="w-full whitespace-nowrap text-sm">
              <thead><tr className="border-b border-slate-100 text-xs text-slate-400">
                <th className="py-2 text-left">カテゴリ</th><th className="py-2 text-right">申請件数</th><th className="py-2 text-right">採択件数</th>
                <th className="py-2 text-right">不採択</th><th className="py-2 text-right">結果待ち</th><th className="py-2 text-right">採択率</th>
              </tr></thead>
              <tbody>
                {[...data.applications.categories, { name: '合計', ...data.applications.total }].map(t => (
                  <tr key={t.name} className={`border-b border-slate-50 ${t.name === '合計' ? 'font-semibold text-slate-900' : ''}`}>
                    <td className="py-2">{t.name}</td>
                    <td className="py-2 text-right">{t.applied}件</td>
                    <td className="py-2 text-right">{t.accepted}件</td>
                    <td className="py-2 text-right">{t.rejected}件</td>
                    <td className="py-2 text-right">{t.waiting}件</td>
                    <td className="py-2 text-right">{rate(t)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex gap-1 border-b border-slate-200">
            {[{ key: 'list' as const, label: '案件一覧' }, { key: 'category' as const, label: 'カテゴリ別実績' }, { key: 'period' as const, label: '4か月ごとの進捗' }].map(t => (
              <button
                key={t.key}
                onClick={() => setView(t.key)}
                className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${
                  view === t.key ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-700'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {view === 'category' && (
            <>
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
                    <td className="py-2 text-right">{!c.targetCount ? '—' : tiered ? `固め${c.name === '合計' ? planSum('floorCount') : (c as { plan?: Plan }).plan?.floorCount ?? 0}／最大${c.targetCount}件` : `${c.targetCount}件`}</td>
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
                      <td className="py-2 text-right">{!c.target ? '—' : c.plan ? `固め${yen(c.plan.floor)}／最大${yen(c.target)}` : yen(c.target)}</td>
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
            </>
          )}

          {view === 'period' && (
            <>
              <p className="text-xs text-slate-500">
                1年を4か月ずつに分けています。期間の目標は年間目標（{tiered ? `固め${yen(floor)}・最大${yen(target)}` : `${yen(target)}・${countOf('targetCount')}件`}）の3分の1です。
              </p>
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
                {data.periods.map(period => {
                  const goal = target / 3
                  const done = sum(confirmed.filter(r => inRange(r, period.from, period.to)))
                  const all = sum(rows.filter(r => inRange(r, period.from, period.to)))
                  const total = sum(confirmed.filter(r => inRange(r, 1, period.to)))
                  const current = year === now.getFullYear() && now.getMonth() + 1 >= period.from && now.getMonth() + 1 <= period.to
                  return (
                    <div key={period.from} className={`card p-4 ${current ? 'ring-2 ring-brand-600' : ''}`}>
                      <h3 className="font-semibold text-slate-900">{period.from}〜{period.to}月{current && <span className="ml-2 text-xs text-brand-700">今の期間</span>}</h3>
                      <p className="mt-2 text-2xl font-bold text-emerald-600">{yen(done)}</p>
                      <p className="text-xs text-slate-500">{tiered
                        ? `確定・固め${yen(floor / 3)}の${percent(done, floor / 3)}／最大${yen(goal)}の${percent(done, goal)}`
                        : `確定・目標${yen(goal)}の${percent(done, goal)}`}</p>
                      <div className="mt-2 h-2 rounded-full bg-slate-100">
                        <div className="h-2 rounded-full bg-brand-600" style={{ width: `${goal ? Math.min(done / goal, 1) * 100 : 0}%` }} />
                      </div>
                      <dl className="mt-3 flex flex-col gap-1 text-sm text-slate-600">
                        {[
                          ['確定＋見込み', `${yen(all)}（${percent(all, goal)}）`],
                          ['件数（確定／見込み含む）', `${period.count}件／${period.countWithForecast}件`],
                          ['申請件数（締切日）', `${period.applications.applied}件`],
                          ['採択／不採択／結果待ち', `${period.applications.accepted}／${period.applications.rejected}／${period.applications.waiting}`],
                          [`${period.to}月までの累計（確定）`, `${yen(total)}（年間の${percent(total, target)}）`],
                        ].map(([label, value]) => (
                          <div key={label} className="flex justify-between gap-2"><dt className="text-xs text-slate-400">{label}</dt><dd>{value}</dd></div>
                        ))}
                      </dl>
                    </div>
                  )
                })}
              </div>

              <div className="card overflow-x-auto p-4">
                <h3 className="mb-1 font-semibold text-slate-900">カテゴリ別の金額（4か月ごと）</h3>
                <p className="mb-3 text-xs text-slate-500">上の段は確定、下の段は確定＋見込みです。</p>
                <table className="w-full whitespace-nowrap text-sm">
                  <thead><tr className="border-b border-slate-100 text-xs text-slate-400">
                    <th className="py-2 text-left">カテゴリ</th>
                    {data.periods.map(period => <th key={period.from} className="py-2 text-right">{period.from}〜{period.to}月</th>)}
                    <th className="py-2 text-right">年間</th>
                  </tr></thead>
                  <tbody>
                    {names.map(name => (
                      <tr key={name} className="border-b border-slate-50">
                        <td className="py-2">{name}</td>
                        {[...data.periods, { from: 1, to: 12 }].map(period => {
                          const own = rows.filter(r => r.category === name && inRange(r, period.from, period.to))
                          return (
                            <td key={`${period.from}-${period.to}`} className="py-2 text-right">
                              {yen(sum(own.filter(r => r.status === 'confirmed')))}
                              <span className="block text-xs text-slate-400">{yen(sum(own))}</span>
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {view === 'list' && (
            <>
              <div className="flex flex-wrap gap-2">
                {['', ...names].map(name => (
                  <button
                    key={name || 'all'}
                    onClick={() => setFilter(name)}
                    className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                      selected === name ? 'bg-brand-600 text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {name || 'すべて'}（{name ? rows.filter(r => r.category === name).length : rows.length}）
                  </button>
                ))}
              </div>

              <div className="card overflow-x-auto p-4">
                <p className="mb-3 text-xs text-slate-500">
                  明細{listed.length}件・確定 {yen(sum(listed.filter(r => r.status === 'confirmed')))}・確定＋見込み {yen(sum(listed))}
                </p>
                <table className="w-full whitespace-nowrap text-sm">
                  <thead><tr className="border-b border-slate-100 text-xs text-slate-400">
                    <th className="py-2 text-left">日付</th><th className="py-2 text-left">顧客</th>
                    {!selected && <th className="py-2 text-left">カテゴリ</th>}
                    <th className="py-2 text-right">金額</th><th className="py-2 pl-3 text-left">区分</th>
                  </tr></thead>
                  <tbody>
                    {listed.map(r => (
                      <tr key={r.id} className="border-b border-slate-50">
                        <td className="py-2 pr-3">{r.date}</td>
                        <td className="py-2 pr-3">{r.payer}</td>
                        {!selected && <td className="py-2 pr-3">{r.category}</td>}
                        <td className="py-2 text-right">{yen(r.amount)}</td>
                        <td className="py-2 pl-3">{r.status === 'confirmed' ? '確定' : '見込み'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!listed.length && <p className="py-6 text-center text-sm text-slate-400">明細はありません</p>}
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}
