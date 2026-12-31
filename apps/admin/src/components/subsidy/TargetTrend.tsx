// 固め・最大の目標の帯と、月ごとの累計の推移（持続化／省力化・新事業ものづくり／その他の3つ）
type Item = { date: string; category: string; amount: number; status: 'confirmed' | 'forecast' }
type Applied = { month: number; category: string; status: string }
type Category = { name: string; target: number; targetCount: number; plan?: { floor: number; floorCount: number; apply?: [number, number] } }

export const GROUPS = [
  { label: '持続化補助金（小規模）', has: (c: string) => c === '持続化補助金' },
  { label: '省力化・新事業進出／ものづくり', has: (c: string) => c === '省力化補助金' || c.startsWith('新事業進出') || c.startsWith('ものづくり') },
  { label: 'その他補助金', has: (c: string) => c !== '持続化補助金' && c !== '省力化補助金' && !c.startsWith('新事業進出') && !c.startsWith('ものづくり') },
]
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)
const cumulative = (values: number[]) => values.map((_, i) => values.slice(0, i + 1).reduce((a, b) => a + b, 0))

function Chart({ title, unit, floor, top, done, extra }: {
  title: string; unit: string; floor: number; top: number; done: number[]; extra?: number[]
}) {
  const all = done.map((v, i) => Math.max(v, extra?.[i] ?? 0))
  const max = Math.max(top, ...all, 1) * 1.08
  const y = (v: number) => 8 + 150 - (v / max) * 150
  const x = (i: number) => 6 + (388 / 12) * (i + 0.5)
  const line = (goal: number) => MONTHS.map(m => `${x(m - 1)},${y(goal * m / 12)}`)
  const show = (v: number) => Math.round(v).toLocaleString()
  // 進捗は年間の目標に対する確定分（12月の累計）の割合
  const reached = (goal: number) => (goal ? `${Math.round(done[11]! / goal * 100)}%` : '—')
  return (
    <div>
      <h4 className="text-sm font-semibold text-slate-900">
        {title}
        <span className="ml-2 text-xs font-normal text-slate-500">{!top ? '目標なし' : floor === top ? `目標 ${show(top)}${unit}：${reached(top)}` : `固め ${show(floor)}${unit}：${reached(floor)}／最大 ${show(top)}${unit}：${reached(top)}`}</span>
      </h4>
      <svg viewBox="0 0 400 190" className="w-full" role="img" aria-label={`${title}の累計の推移`}>
        <line x1="6" x2="394" y1="158" y2="158" stroke="#cbd5e1" />
        {top > 0 && <polygon points={[...line(floor), ...line(top).reverse()].join(' ')} fill="#0f172a" opacity="0.1" />}
        {MONTHS.map((m, i) => (
          <g key={m}>
            {(extra?.[i] ?? 0) > done[i]! && <rect x={x(i) - 10} y={y(extra![i]!)} width="20" height={158 - y(extra![i]!)} rx="2" fill="#94a3b8" opacity="0.4" />}
            <rect x={x(i) - 10} y={y(done[i]!)} width="20" height={158 - y(done[i]!)} rx="2" fill={done[i]! >= floor * m / 12 ? '#059669' : '#f59e0b'} opacity="0.85" />
            <text x={x(i)} y="170" textAnchor="middle" fontSize="9" fill="#64748b">{m}月</text>
            <text x={x(i)} y="183" textAnchor="middle" fontSize="9" fontWeight="bold" fill="#0f172a">{show(done[i]!)}</text>
          </g>
        ))}
        {top > 0 && [floor, top].map((goal, i) => <polyline key={i} points={line(goal).join(' ')} fill="none" stroke="#0f172a" strokeWidth="2.5" />)}
      </svg>
    </div>
  )
}

export function TargetTrend({ year, rows, applied, categories }: { year: number; rows: Item[]; applied: Applied[]; categories: Category[] }) {
  // 固め・最大の二段階がない年（2026年まで）は、年間目標の線1本で表示する
  const tiered = categories.some(c => c.plan)
  return (
    <div className="card p-4">
      <h3 className="font-semibold text-slate-900">{year}年の推移（月ごとの累計）</h3>
      <p className="mb-3 text-xs text-slate-500">
        {tiered
          ? '黒い線は固め（下）と最大（上）の目標を12か月に均等に割ったものです。緑は固め以上、オレンジは固め未満、'
          : '黒い線は年間目標を12か月に均等に割ったものです。緑は目標以上、オレンジは目標未満、'}
        売上の薄い灰色は見込みを含めた額です。件数は申請の締切月で数えます。
      </p>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {GROUPS.map(group => {
          const own = categories.filter(c => group.has(c.name))
          const total = (pick: (c: Category) => number) => own.reduce((s, c) => s + pick(c), 0)
          const sales = (items: Item[]) => cumulative(MONTHS.map(m => items
            .filter(r => group.has(r.category) && Number(r.date.slice(5, 7)) === m)
            .reduce((s, r) => s + r.amount, 0) / 10_000))
          const count = (statuses?: string[]) => cumulative(MONTHS.map(m => applied
            .filter(a => group.has(a.category) && a.month === m && (!statuses || statuses.includes(a.status))).length))
          return (
            <div key={group.label} className="flex flex-col gap-4">
              <h3 className="rounded-lg bg-sky-900 py-1.5 text-center text-sm font-semibold text-white">{group.label}</h3>
              <Chart title="売上（万円）" unit="万" floor={total(c => tiered ? c.plan?.floor ?? 0 : c.target) / 10_000} top={total(c => c.target) / 10_000}
                done={sales(rows.filter(r => r.status === 'confirmed'))} extra={sales(rows)} />
              <Chart title="申請件数" unit="件" floor={total(c => c.plan?.apply?.[0] ?? 0)} top={total(c => c.plan?.apply?.[1] ?? 0)} done={count()} />
              <Chart title="採択件数" unit="件" floor={total(c => tiered ? c.plan?.floorCount ?? 0 : c.targetCount)} top={total(c => c.targetCount)} done={count(['accepted', 'completed'])} />
            </div>
          )
        })}
      </div>
    </div>
  )
}
