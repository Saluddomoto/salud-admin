// 年間目標に対して、確定の売上と「結果待ちが採択された場合の見込み」を重ねて表示する
import { GROUPS } from '@/components/subsidy/TargetTrend'

type Item = { category: string; amount: number; status?: 'confirmed' | 'forecast' }
type Applied = { category: string; status: string }
type Category = { name: string; target: number; targetCount: number }

const man = (n: number) => `${Math.round(n / 10_000).toLocaleString()}万円`
const pct = (value: number, goal: number) => (goal ? `${Math.round(value / goal * 100)}%` : '—')

function Bar({ label, done, waiting, goal, show }: {
  label: string; done: number; waiting: number; goal: number; show: (n: number) => string
}) {
  const max = Math.max(goal, done + waiting, 1)
  return (
    <div>
      <div className="flex justify-between gap-2 text-xs text-slate-500">
        <span>{label}</span>
        <span>{goal ? `目標 ${show(goal)}` : '目標なし'}</span>
      </div>
      <div className="relative mt-1 h-4 rounded bg-slate-100">
        <div className="absolute inset-y-0 left-0 rounded-l bg-emerald-600" style={{ width: `${done / max * 100}%` }} />
        <div className="absolute inset-y-0 bg-sky-400" style={{ left: `${done / max * 100}%`, width: `${waiting / max * 100}%` }} />
        {goal > 0 && <div className="absolute -inset-y-1 w-0.5 bg-slate-900" style={{ left: `calc(${goal / max * 100}% - 2px)` }} />}
      </div>
      <p className="mt-1 text-sm text-slate-700">
        <b className="text-emerald-700">{show(done)}</b> ＋ <b className="text-sky-600">{show(waiting)}</b> ＝ <b>{show(done + waiting)}</b>
        {goal > 0 && <span className="ml-1 text-xs text-slate-500">（確定{pct(done, goal)}・見込み込み{pct(done + waiting, goal)}）</span>}
      </p>
    </div>
  )
}

export function PendingOutlook({ year, rows, pending, applied, categories }: {
  year: number; rows: Item[]; pending: Item[]; applied: Applied[]; categories: Category[]
}) {
  const groups = [{ label: '補助金事業の合計', has: (_: string) => true }, ...GROUPS]
  const yen = (items: Item[]) => items.reduce((s, r) => s + r.amount, 0)
  const count = (n: number) => `${n}件`
  const goal = categories.reduce((s, c) => s + c.target, 0)
  // 確定には、この年の申請で翌年以降に確定した分も含める
  const confirmed = [...rows, ...pending].filter(r => r.status === 'confirmed')
  const waiting = pending.filter(r => r.status !== 'confirmed')
  const done = yen(confirmed)
  return (
    <div className="card p-4">
      <h3 className="font-semibold text-slate-900">{year}年の目標と、結果待ちを含めた見込み</h3>
      <p className="mb-3 text-xs text-slate-500">
        緑は確定、水色は{year}年に申請して結果待ちの案件がすべて採択された場合の見込み、黒い線は年間目標です。見込みは発表や入金が翌年でも{year}年に含めます。
      </p>
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {[
          { label: '全体の達成率（確定）', value: done, color: 'text-emerald-700' },
          { label: '全体の達成率（見込み込み）', value: done + yen(waiting), color: 'text-sky-600' },
        ].map(t => (
          <div key={t.label} className="rounded-lg bg-slate-50 p-3 text-center">
            <p className="text-xs text-slate-500">{t.label}</p>
            <p className={`text-3xl font-bold ${t.color}`}>{pct(t.value, goal)}</p>
            <p className="text-xs text-slate-500">{man(t.value)}／目標 {man(goal)}</p>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {groups.map(group => {
          const own = categories.filter(c => group.has(c.name))
          const mine = applied.filter(a => group.has(a.category))
          return (
            <div key={group.label} className="flex flex-col gap-3 rounded-lg border border-slate-200 p-3">
              <h4 className="text-sm font-semibold text-slate-900">{group.label}</h4>
              <Bar label="売上" show={man}
                done={yen(confirmed.filter(r => group.has(r.category)))}
                waiting={yen(waiting.filter(r => group.has(r.category)))}
                goal={own.reduce((s, c) => s + c.target, 0)} />
              <Bar label="採択件数" show={count}
                done={mine.filter(a => a.status === 'accepted' || a.status === 'completed').length}
                waiting={mine.filter(a => a.status === 'submitted').length}
                goal={own.reduce((s, c) => s + c.targetCount, 0)} />
            </div>
          )
        })}
      </div>
    </div>
  )
}
