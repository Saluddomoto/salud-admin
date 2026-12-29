// 日本の祝日（2020年以降の現行ルール。春分・秋分は計算値で、正式には前年2月の官報で決まる）
const cache = new Map<number, Set<string>>()

const pad = (n: number) => String(n).padStart(2, '0')
const iso = (d: Date) => d.toISOString().slice(0, 10)
const addDays = (date: string, n: number) => iso(new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000))
const dow = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()

function holidaysOf(year: number): Set<string> {
  const day = (m: number, d: number) => `${year}-${pad(m)}-${pad(d)}`
  const nthMonday = (m: number, n: number) => day(m, 1 + ((8 - dow(day(m, 1))) % 7) + (n - 1) * 7)
  const equinox = (base: number) => Math.floor(base + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4))

  const base = [
    day(1, 1), nthMonday(1, 2), day(2, 11), day(2, 23), day(3, equinox(20.8431)),
    day(4, 29), day(5, 3), day(5, 4), day(5, 5), nthMonday(7, 3), day(8, 11),
    nthMonday(9, 3), day(9, equinox(23.2488)), nthMonday(10, 2), day(11, 3), day(11, 23),
  ].sort()
  const all = new Set(base)

  // 祝日にはさまれた平日は休日
  for (const d of base) {
    const between = addDays(d, 1)
    if (all.has(addDays(d, 2)) && !all.has(between) && dow(between) !== 0) all.add(between)
  }
  // 日曜の祝日は、次の祝日でない日が振替休日
  for (const d of base) {
    if (dow(d) !== 0) continue
    let next = addDays(d, 1)
    while (all.has(next)) next = addDays(next, 1)
    all.add(next)
  }
  return all
}

export function isJapaneseHoliday(date: string): boolean {
  const year = Number(date.slice(0, 4))
  if (!cache.has(year)) cache.set(year, holidaysOf(year))
  return cache.get(year)!.has(date)
}
