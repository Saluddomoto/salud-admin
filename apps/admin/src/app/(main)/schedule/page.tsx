'use client'

import { useCallback, useEffect, useMemo, useState, useRef } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { isJapaneseHoliday } from '@/lib/holidays'
import { Modal } from '@/components/Modal'
import { deleteEvent, fetchDashboardSettings, fetchEvents, fetchMyProfile, fetchProfiles, fetchSubsidyProgramDeadlines, insertEvent, updateEvent, type DbEvent, type DbProfile, type DbSubsidyProgramDeadline } from '@/lib/db'

const WEEK_DAYS = ['月', '火', '水', '木', '金', '土', '日']

const CATEGORY_META: Record<DbEvent['category'], { label: string; color: string; cls: string }> = {
  sales:         { label: '商談', color: '#f59e0b', cls: 'bg-amber-100 text-amber-700' },
  first_meeting: { label: '見込み案件初回商談', color: '#14b8a6', cls: 'bg-teal-100 text-teal-700' },
  meeting:       { label: '面談', color: '#6366f1', cls: 'bg-indigo-100 text-indigo-700' },
  deadline:      { label: '締切', color: '#ef4444', cls: 'bg-rose-100 text-rose-700' },
  internal:      { label: '社内', color: '#64748b', cls: 'bg-slate-100 text-slate-600' },
}

// 入力者（担当者）ごとの色分け（キーは苗字。full_name の前方一致で判定）
const ASSIGNEE_COLORS: Record<string, string> = {
  '堂本': '#2563eb', // blue
  '神前': '#0891b2', // cyan
  '栗原': '#10b981', // emerald
  '和家': '#8b5cf6', // violet
  '三戸部': '#f97316', // orange
  '檜原': '#ec4899', // pink
}
const DEFAULT_ASSIGNEE_COLOR = '#94a3b8' // slate（上記以外）

function assigneeColor(name?: string | null): string {
  if (!name) return DEFAULT_ASSIGNEE_COLOR
  const key = Object.keys(ASSIGNEE_COLORS).find(k => name.startsWith(k))
  return (key ? ASSIGNEE_COLORS[key] : undefined) ?? DEFAULT_ASSIGNEE_COLOR
}

function toISODate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** その週の月曜日を返す */
function mondayOf(d: Date): Date {
  const monday = new Date(d)
  monday.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return monday
}

function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1)
}

function addMonths(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + n, 1)
}

const fmtTime = (t: string) => t.slice(0, 5)

// メンバー別表示でいつも行を出す人（それ以外の人は、表示中の期間に予定があるときだけ行を出す）
const MAIN_MEMBERS = ['堂本', '栗原', '和家', '檜原']
const CELL_LIMIT = 3

function timeLabel(e: DbEvent): string {
  const s = fmtTime(e.start_time)
  const t = fmtTime(e.end_time)
  if (s === '00:00' && t === '23:59') return '終日'
  return s === t ? s : `${s}–${t}`
}

const dayLabel = (date: string) =>
  `${Number(date.slice(5, 7))}/${Number(date.slice(8))}（${'日月火水木金土'[new Date(`${date}T00:00:00`).getDay()]}）`

const REPEATS = { none: '繰り返さない', weekly: '毎週', biweekly: '隔週', monthly: '毎月' } as const
const MAX_REPEAT = 60

/** 開始日から終了日までの繰り返しの日付。毎月は同じ日がない月を飛ばす */
function repeatDates(start: string, until: string, repeat: string): string[] {
  const first = new Date(`${start}T00:00:00`)
  const dates: string[] = []
  for (let i = 0; dates.length <= MAX_REPEAT; i++) {
    const d = new Date(first)
    if (repeat === 'monthly') d.setMonth(first.getMonth() + i, 1)
    else d.setDate(first.getDate() + i * (repeat === 'biweekly' ? 14 : 7))
    if (repeat === 'monthly') {
      if (toISODate(d) > until) break
      d.setDate(first.getDate())
      if (d.getDate() !== first.getDate()) continue
    }
    if (toISODate(d) > until) break
    dates.push(toISODate(d))
  }
  return dates
}

// 土日と祝日（赤で表示する日）
const isRedDate = (date: string) =>
  [0, 6].includes(new Date(`${date}T00:00:00`).getDay()) || isJapaneseHoliday(date)

// ターム：1年を4か月ごとに区切る（第1=1〜4月、第2=5〜8月、第3=9〜12月）
const termStart = (d: Date) => new Date(d.getFullYear(), Math.floor(d.getMonth() / 4) * 4, 1)
const termName = (start: Date) =>
  `${start.getFullYear()}年 第${start.getMonth() / 4 + 1}ターム（${start.getMonth() + 1}〜${start.getMonth() + 4}月）`

const deadlineName = (d: DbSubsidyProgramDeadline) => [d.program_name, d.round_label].filter(Boolean).join(' ')

/** 補助金の締切（赤い帯で表示し、押しても予定の追加画面は開かない） */
function Deadlines({ list }: { list: DbSubsidyProgramDeadline[] }) {
  return (
    <>
      {list.map(d => (
        <div
          key={d.id}
          onClick={ev => ev.stopPropagation()}
          className="mb-1 rounded bg-red-600 px-1.5 py-0.5 text-left text-[10px] font-semibold leading-snug text-white"
          title={[deadlineName(d), d.notes].filter(Boolean).join('\n')}
        >
          締切 {deadlineName(d)}
        </div>
      ))}
    </>
  )
}

type FormState = { id?: string; date: string; userId: string; event?: DbEvent }

/** 参加メンバーを色の丸だけで表す（名前はマウスを合わせると出る） */
function Dots({ ids, members }: { ids?: string[]; members: DbProfile[] }) {
  const list = members.filter(m => ids?.includes(m.id))
  if (list.length === 0) return null
  return (
    <span className="ml-1 inline-flex flex-shrink-0 gap-0.5 align-middle">
      {list.map(m => (
        <span key={m.id} className="h-2 w-2 rounded-full" style={{ background: assigneeColor(m.full_name) }} title={m.full_name} />
      ))}
    </span>
  )
}

function EventChip({ e, members, onClick }: { e: DbEvent; members: DbProfile[]; onClick: () => void }) {
  const color = assigneeColor(e.profiles?.full_name)
  return (
    <button
      type="button"
      onClick={ev => { ev.stopPropagation(); onClick() }}
      className="block w-full rounded-md border-l-[3px] px-1.5 py-1 text-left leading-snug"
      style={{ borderLeftColor: color, background: `${color}14` }}
      title={`${timeLabel(e)} ${e.title}`}
    >
      <span className="block text-[10px] text-slate-500">{timeLabel(e)}<Dots ids={e.participant_ids} members={members} /></span>
      <span className="block truncate text-xs font-medium text-slate-800">{e.title}</span>
    </button>
  )
}

export default function SchedulePage() {
  const [events,   setEvents]   = useState<DbEvent[]>([])
  const [members,  setMembers]  = useState<DbProfile[]>([])
  const [loading,  setLoading]  = useState(true)
  const [category, setCategory] = useState('')
  const [assignee, setAssignee] = useState('')
  const [view, setView] = useState<'members' | 'week' | 'month' | 'term'>('members')
  const [hidden, setHidden] = useState<string[]>([])
  const [form, setForm] = useState<FormState | null>(null)
  const [detail, setDetail] = useState<DbEvent | null>(null)
  const [dayList, setDayList] = useState<{ date: string; userId: string } | null>(null)
  const [mobileDay, setMobileDay] = useState(() => toISODate(new Date()))
  const [syncing, setSyncing] = useState(false)
  const [repeat, setRepeat] = useState('none')
  const [myId, setMyId] = useState('')
  const [deadlines, setDeadlines] = useState<DbSubsidyProgramDeadline[]>([])

  useEffect(() => {
    fetchSubsidyProgramDeadlines().then(setDeadlines).catch(() => {})
  }, [])
  const [termCursor, setTermCursor] = useState(() => termStart(new Date()))
  const [meetUrl, setMeetUrl] = useState('')

  // 週例MTGの会議室（ダッシュボードの Meet 欄と共通）。会議室のURLのときだけボタンを出す
  useEffect(() => {
    fetchDashboardSettings()
      .then(d => setMeetUrl(/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(d?.meet_url ?? '') ? d!.meet_url! : ''))
      .catch(() => {})
  }, [])

  useEffect(() => {
    fetchMyProfile().then(p => setMyId(p?.id ?? '')).catch(() => {})
  }, [])
  const [weekStart, setWeekStart] = useState(() => mondayOf(new Date()))
  const [monthCursor, setMonthCursor] = useState(() => startOfMonth(new Date()))
  const [saving,    setSaving]    = useState(false)

  const today = toISODate(new Date())
  // 今日を含めず、大晦日まであと何日か
  const year = Number(today.slice(0, 4))
  const termEnd = new Date(year, termStart(new Date()).getMonth() + 4, 0)
  const termDaysLeft = Math.round((Date.UTC(year, termEnd.getMonth(), termEnd.getDate()) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
  const daysLeft = Math.round((Date.UTC(year, 11, 31) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
  const weekDates = useMemo(
    () => Array.from({ length: 7 }, (_, i) => {
      const d = new Date(weekStart)
      d.setDate(weekStart.getDate() + i)
      return toISODate(d)
    }),
    [weekStart],
  )

  const weekFrom = weekDates[0]!
  const weekTo   = weekDates[6]!

  // 月表示用：当月を含む週単位のグリッド（月初の週の月曜〜月末の週の日曜）を生成
  const monthDates = useMemo(() => {
    const first = startOfMonth(monthCursor)
    const last = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + 1, 0)
    const gridStart = mondayOf(first)
    const lastDow = (last.getDay() + 6) % 7 // 0=月 ... 6=日
    const gridEnd = new Date(last)
    gridEnd.setDate(last.getDate() + (6 - lastDow))
    const days = Math.round((gridEnd.getTime() - gridStart.getTime()) / 86_400_000) + 1
    return Array.from({ length: days }, (_, i) => {
      const d = new Date(gridStart)
      d.setDate(gridStart.getDate() + i)
      return toISODate(d)
    })
  }, [monthCursor])

  const monthFrom = monthDates[0]!
  const monthTo   = monthDates[monthDates.length - 1]!

  const termMonths = useMemo(() => Array.from({ length: 4 }, (_, i) => addMonths(termCursor, i)), [termCursor])
  const termFrom = toISODate(termCursor)
  const termTo   = toISODate(new Date(termCursor.getFullYear(), termCursor.getMonth() + 4, 0))

  const rangeFrom = view === 'term' ? termFrom : view === 'month' ? monthFrom : weekFrom
  const rangeTo   = view === 'term' ? termTo   : view === 'month' ? monthTo   : weekTo

  // 期間を続けて切り替えたとき、前の期間の読み込み結果で上書きしないようにする
  const latestLoad = useRef(0)
  const load = useCallback(() => {
    const id = ++latestLoad.current
    setLoading(true)
    fetchEvents(rangeFrom, rangeTo)
      .then(list => { if (id === latestLoad.current) setEvents(list) })
      .finally(() => { if (id === latestLoad.current) setLoading(false) })
  }, [rangeFrom, rangeTo])

  useEffect(load, [load])

  // 担当者の選択肢（有効なメンバー全員。予定がまだ無い人も選べる）
  useEffect(() => {
    fetchProfiles().then(ps => setMembers(ps.filter(p => p.is_active))).catch(() => {})
  }, [])

  // Google カレンダー同期（10分以内の再同期はサーバー側でスキップされる）
  useEffect(() => {
    fetch('/api/google/sync')
      .then(r => r.json())
      .then(r => { if (r.synced > 0) load() })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const moveWeek = (weeks: number) => {
    const d = new Date(weekStart)
    d.setDate(d.getDate() + weeks * 7)
    setWeekStart(d)
  }

  const moveMonth = (n: number) => setMonthCursor(prev => addMonths(prev, n))
  const goToday = () => {
    setTermCursor(termStart(new Date()))
    setWeekStart(mondayOf(new Date()))
    setMonthCursor(startOfMonth(new Date()))
  }

  const assignees = [...new Set([...members.map(m => m.full_name), ...events.map(e => e.profiles?.full_name)].filter(Boolean))] as string[]

  const filtered = events.filter(e => {
    if (category && e.category !== category) return false
    if (assignee && e.profiles?.full_name !== assignee) return false
    if (hidden.includes(e.assigned_user_id ?? '')) return false
    return true
  })

  // メンバー別表示の行：主な4人を先に、他の人は予定があるときだけ
  const mainRank = (name: string) => {
    const i = MAIN_MEMBERS.findIndex(k => name.startsWith(k))
    return i < 0 ? MAIN_MEMBERS.length : i
  }
  const rowMembers = members
    .filter(m => mainRank(m.full_name) < MAIN_MEMBERS.length || events.some(e => e.assigned_user_id === m.id))
    .sort((a, b) => mainRank(a.full_name) - mainRank(b.full_name))
  const shownMembers = rowMembers.filter(m => !hidden.includes(m.id) && (!assignee || m.full_name === assignee))
  const eventsOf = (userId: string, date: string) =>
    filtered.filter(e => e.assigned_user_id === userId && e.event_date === date)
  const activeDay = weekDates.includes(mobileDay) ? mobileDay : weekFrom

  // 下の予定一覧には、ログインしている本人の予定だけを出す
  const myEvents = filtered.filter(e => e.assigned_user_id === myId || e.participant_ids?.includes(myId))

  const deadlinesOn = (date: string) => deadlines.filter(d => d.deadline_date === date)
  const nextDeadline = deadlines.find(d => d.deadline_date >= today)
  const nextDeadlineDays = nextDeadline
    ? Math.round((Date.parse(`${nextDeadline.deadline_date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
    : 0

  const toggleMember = (id: string) =>
    setHidden(h => h.includes(id) ? h.filter(x => x !== id) : [...h, id])

  const openNew = (date = today, userId = '') => { setRepeat('none'); setForm({ date, userId }) }
  const openEdit = (e: DbEvent) => {
    setDetail(null)
    setRepeat('none')
    setForm({ id: e.id, date: e.event_date, userId: e.assigned_user_id ?? '', event: e })
  }
  const openDetail = (e: DbEvent) => { setDayList(null); setDetail(e) }

  const syncNow = async () => {
    setSyncing(true)
    try {
      const res = await fetch('/api/google/sync?force=1')
      if (!res.ok) throw new Error(`${res.status}`)
      load()
    } catch {
      alert('Googleカレンダーの同期に失敗しました')
    } finally {
      setSyncing(false)
    }
  }

  const handleDelete = async (e: DbEvent, following = false) => {
    const where = e.google_event_id ? '\nGoogleカレンダーからも削除されます（繰り返しの予定は、この日の分だけ）。' : ''
    const target = following ? `${dayLabel(e.event_date)}以降の「${e.title}」をすべて` : `「${e.title}」を`
    if (!confirm(`${target}削除しますか？${where}`)) return
    try {
      await deleteEvent(e.id, following)
      setDetail(null)
      load()
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err))
    }
  }

  const rangeLabel = view === 'term'
    ? termName(termCursor)
    : view === 'month'
    ? `${monthCursor.getFullYear()}年${monthCursor.getMonth() + 1}月`
    : `${weekFrom.replace(/-/g, '/')} 〜 ${weekTo.slice(5).replace('-', '/')}`

  const handleSubmit = async (ev: React.FormEvent<HTMLFormElement>) => {
    ev.preventDefault()
    const f = new FormData(ev.currentTarget)
    setSaving(true)
    try {
      const input = {
        participant_ids: f.getAll('participant_ids').map(String),
        title:      String(f.get('title')),
        event_date: String(f.get('event_date')),
        start_time: String(f.get('start_time')),
        end_time:   String(f.get('end_time') || f.get('start_time')),
        category:   String(f.get('category') ?? 'meeting'),
        notes:      String(f.get('notes') ?? '') || null,
        assigned_user_id: String(f.get('assigned_user_id') || '') || undefined,
      }
      if (form?.id) await updateEvent(form.id, input)
      else if (repeat === 'none') await insertEvent(input)
      else {
        const dates = repeatDates(input.event_date, String(f.get('repeat_until')), repeat)
        if (dates.length === 0) throw new Error('終了日は開始日以降にしてください')
        if (dates.length > MAX_REPEAT) throw new Error(`繰り返しは${MAX_REPEAT}回までです。終了日を早めてください`)
        await insertEvent({ ...input, dates })
      }
      setForm(null)
      load()
    } catch (e) {
      alert(`保存に失敗しました: ${e instanceof Error ? e.message : e}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6">
      <PageHeader title="スケジュール" description={rangeLabel}>
        {meetUrl && (
          <a href={meetUrl} target="_blank" rel="noopener noreferrer" className="btn-primary text-sm">週例MTGに入室</a>
        )}
        <div className="inline-flex rounded-lg border border-slate-200 p-1">
          <button
            className={`rounded-md px-3 py-1 text-sm font-medium transition-colors ${view === 'members' ? 'bg-brand-600 text-white' : 'text-slate-500 hover:text-slate-700'}`}
            onClick={() => setView('members')}
          >
            メンバー別
          </button>
          <button
            className={`rounded-md px-3 py-1 text-sm font-medium transition-colors ${view === 'week' ? 'bg-brand-600 text-white' : 'text-slate-500 hover:text-slate-700'}`}
            onClick={() => setView('week')}
          >
            週表示
          </button>
          <button
            className={`rounded-md px-3 py-1 text-sm font-medium transition-colors ${view === 'month' ? 'bg-brand-600 text-white' : 'text-slate-500 hover:text-slate-700'}`}
            onClick={() => setView('month')}
          >
            月表示
          </button>
          <button
            className={`rounded-md px-3 py-1 text-sm font-medium transition-colors ${view === 'term' ? 'bg-brand-600 text-white' : 'text-slate-500 hover:text-slate-700'}`}
            onClick={() => setView('term')}
          >
            ターム表示
          </button>
        </div>
        <div className="flex items-center gap-1">
          <button className="btn-secondary px-2.5 text-sm" onClick={() => view === 'term' ? setTermCursor(c => addMonths(c, -4)) : view === 'month' ? moveMonth(-1) : moveWeek(-1)}>◀</button>
          <button className="btn-secondary text-sm" onClick={goToday}>{view === 'term' ? '今ターム' : view === 'month' ? '今月' : '今週'}</button>
          <button className="btn-secondary px-2.5 text-sm" onClick={() => view === 'term' ? setTermCursor(c => addMonths(c, 4)) : view === 'month' ? moveMonth(1) : moveWeek(1)}>▶</button>
        </div>
        <select className="input w-32 text-sm" value={category} onChange={e => setCategory(e.target.value)}>
          <option value="">全カテゴリ</option>
          {Object.entries(CATEGORY_META).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
        </select>
        <select className="input w-32 text-sm" value={assignee} onChange={e => setAssignee(e.target.value)}>
          <option value="">全員</option>
          {assignees.map(a => <option key={a} value={a}>{a}</option>)}
        </select>
        <button className="btn-secondary text-sm" onClick={syncNow} disabled={syncing}>{syncing ? '同期中...' : '↻ Google同期'}</button>
        <button className="btn-primary text-sm" onClick={() => openNew()}>+ 予定を追加</button>
      </PageHeader>

      <p className="px-1 text-sm text-slate-600">
        {year}年は
        {daysLeft === 0 ? '今日で最後です' : <>あと<span className="mx-1 text-2xl font-bold text-brand-600">{daysLeft}</span>日</>}
        <span className="ml-4">{termName(termStart(new Date()))}は{termDaysLeft === 0 ? '今日まで' : <>あと<span className="mx-1 text-lg font-bold text-brand-600">{termDaysLeft}</span>日</>}</span>
      </p>

      {nextDeadline && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          次の締切：{dayLabel(nextDeadline.deadline_date)} {deadlineName(nextDeadline)}
          <span className="ml-2 font-bold">{nextDeadlineDays === 0 ? '今日まで' : `あと${nextDeadlineDays}日`}</span>
        </p>
      )}

      {/* 名前ボタンで表示・非表示を切り替える */}
      <div className="flex flex-wrap items-center gap-2 px-1">
        {rowMembers.map(m => (
          <button
            key={m.id}
            type="button"
            aria-pressed={!hidden.includes(m.id)}
            onClick={() => toggleMember(m.id)}
            className={`flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-700 ${hidden.includes(m.id) ? 'opacity-40' : ''}`}
          >
            <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ background: assigneeColor(m.full_name) }} />
            {m.full_name}
          </button>
        ))}
      </div>

      {view === 'members' && (
        <>
          {/* パソコン：人 × 曜日 */}
          <div className="card hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[860px] table-fixed border-collapse">
              <thead>
                <tr>
                  <th className="w-24 border-b border-slate-100" />
                  {weekDates.map(date => (
                    <th key={date} className={`border-b border-l border-slate-100 py-2 text-xs font-semibold ${isRedDate(date) ? 'text-red-600' : date === today ? 'text-brand-600' : 'text-slate-600'} ${date === today ? 'bg-brand-50' : ''}`}>
                      <button type="button" className="w-full hover:underline" onClick={() => openNew(date)} title="この日に予定を追加">{dayLabel(date)}</button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {weekDates.some(date => deadlinesOn(date).length > 0) && (
                  <tr>
                    <th className="border-b border-slate-100 px-2 text-left text-xs font-bold text-red-600">締切</th>
                    {weekDates.map(date => (
                      <td key={date} className="border-b border-l border-slate-100 p-1 align-top"><Deadlines list={deadlinesOn(date)} /></td>
                    ))}
                  </tr>
                )}
                {shownMembers.map(m => (
                  <tr key={m.id}>
                    <th className="border-b border-l-[5px] border-b-slate-100 px-2 text-left text-xs font-bold text-slate-800" style={{ borderLeftColor: assigneeColor(m.full_name) }}>
                      {m.full_name}
                    </th>
                    {weekDates.map(date => {
                      const list = eventsOf(m.id, date)
                      return (
                        <td
                          key={date}
                          onClick={() => openNew(date, m.id)}
                          className={`group h-24 cursor-pointer border-b border-l border-slate-100 p-1 align-top hover:bg-slate-50 ${date === today ? 'bg-brand-50/50' : ''}`}
                        >
                          <div className="space-y-1">
                            {list.slice(0, CELL_LIMIT).map(e => <EventChip key={e.id} e={e} members={members} onClick={() => openDetail(e)} />)}
                            {list.length > CELL_LIMIT && (
                              <button type="button" className="px-1 text-[11px] font-medium text-brand-600" onClick={ev => { ev.stopPropagation(); setDayList({ date, userId: m.id }) }}>
                                他{list.length - CELL_LIMIT}件
                              </button>
                            )}
                            <span className="hidden px-1 text-[11px] text-slate-400 group-hover:block">+ 追加</span>
                          </div>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* スマホ：1日分を人ごとに並べる */}
          <div className="sm:hidden">
            <div className="mb-3 grid grid-cols-7 gap-1">
              {weekDates.map(date => (
                <button key={date} type="button" onClick={() => setMobileDay(date)} className={`rounded-lg py-1.5 text-center text-[11px] ${date === activeDay ? (isRedDate(date) ? 'bg-red-600 text-white' : 'bg-brand-600 text-white') : (isRedDate(date) ? 'bg-white text-red-600' : 'bg-white text-slate-600')}`}>
                  {'日月火水木金土'[new Date(`${date}T00:00:00`).getDay()]}
                  <span className="block text-sm font-bold">{Number(date.slice(8))}</span>
                </button>
              ))}
            </div>
            <Deadlines list={deadlinesOn(activeDay)} />
            <div className="space-y-2">
              {shownMembers.map(m => (
                <div key={m.id} className="card border-l-[5px] p-3" style={{ borderLeftColor: assigneeColor(m.full_name) }}>
                  <div className="mb-1.5 flex items-center justify-between">
                    <p className="text-sm font-bold text-slate-800">{m.full_name}</p>
                    <button type="button" className="text-xs text-brand-600" onClick={() => openNew(activeDay, m.id)}>+ 追加</button>
                  </div>
                  <div className="space-y-1">
                    {eventsOf(m.id, activeDay).map(e => <EventChip key={e.id} e={e} members={members} onClick={() => openDetail(e)} />)}
                    {eventsOf(m.id, activeDay).length === 0 && <p className="text-xs text-slate-400">予定なし</p>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {(view === 'week' || view === 'month') && (view === 'month' ? (
      <div className="card overflow-x-auto">
        <div className="grid min-w-[700px] grid-cols-7 divide-x divide-slate-100 border-b border-slate-100">
          {WEEK_DAYS.map((d, i) => (
            <div key={d} className={`px-3 py-2 text-center text-xs font-medium ${i >= 5 ? 'text-red-600' : 'text-slate-500'}`}>{d}</div>
          ))}
        </div>
        <div className="grid min-w-[700px] grid-cols-7 divide-x divide-y divide-slate-100 overflow-hidden">
          {monthDates.map((date, i) => {
            const dayEvents = filtered.filter(e => e.event_date === date)
            const isToday = date === today
            const inMonth = Number(date.slice(5, 7)) === monthCursor.getMonth() + 1
            const isWeekend = isRedDate(date)
            const shown = dayEvents.slice(0, 3)
            const extra = dayEvents.length - shown.length

            return (
              <div key={date} onClick={() => openNew(date)} title="この日に予定を追加" className={`min-h-[104px] cursor-pointer p-1.5 hover:bg-slate-100 ${isToday ? 'bg-brand-50/50' : !inMonth ? 'bg-slate-50/40' : isWeekend ? 'bg-slate-50/40' : ''}`}>
                <p className={`mb-1 text-right text-xs font-semibold ${isWeekend ? (inMonth ? 'text-red-600' : 'text-red-300') : isToday ? 'text-brand-600' : !inMonth ? 'text-slate-300' : 'text-slate-600'}`}>
                  {parseInt(date.slice(8), 10)}
                </p>
                <Deadlines list={deadlinesOn(date)} />
                <div className="space-y-1">
                  {shown.map(e => {
                    const meta = CATEGORY_META[e.category]
                    const aColor = assigneeColor(e.profiles?.full_name)
                    return (
                      <div
                        key={e.id}
                        onClick={ev => { ev.stopPropagation(); openDetail(e) }}
                        className="cursor-pointer truncate rounded px-1 py-0.5 text-[10px] font-medium leading-tight"
                        style={{ background: `${aColor}1a`, color: aColor }}
                        title={`${fmtTime(e.start_time)} ${e.title}（${meta.label}・${e.profiles?.full_name ?? '—'}）`}
                      >
                        {fmtTime(e.start_time)} {e.title}<Dots ids={e.participant_ids} members={members} />
                      </div>
                    )
                  })}
                  {extra > 0 && <button type="button" className="px-1 text-[10px] text-brand-600" onClick={ev => { ev.stopPropagation(); setDayList({ date, userId: '' }) }}>+{extra}件</button>}
                </div>
              </div>
            )
          })}
        </div>
      </div>
      ) : (
      <div className="card overflow-x-auto">
      <div className="grid min-w-[700px] grid-cols-7 divide-x divide-slate-100 overflow-hidden">
        {weekDates.map((date, i) => {
          const dayEvents = filtered.filter(e => e.event_date === date)
          const isToday = date === today
          const isWeekend = isRedDate(date)

          return (
            <div key={date} onClick={() => openNew(date)} title="この日に予定を追加" className={`min-h-[420px] cursor-pointer hover:bg-slate-100 ${isToday ? 'bg-brand-50/50' : isWeekend ? 'bg-slate-50/50' : ''}`}>
              <div className={`border-b border-slate-100 px-3 py-2.5 text-center ${isToday ? 'bg-brand-600 text-white' : ''}`}>
                <p className={`text-xs ${isToday ? 'text-brand-100' : isWeekend ? 'text-red-600' : 'text-slate-400'}`}>{WEEK_DAYS[i]}</p>
                <p className={`text-lg font-bold ${isToday ? 'text-white' : isWeekend ? 'text-red-600' : 'text-slate-800'}`}>
                  {parseInt(date.slice(8), 10)}
                </p>
              </div>
              <div className="flex flex-col gap-1.5 p-2">
                <Deadlines list={deadlinesOn(date)} />
                {dayEvents.map(e => {
                  const meta = CATEGORY_META[e.category]
                  const aColor = assigneeColor(e.profiles?.full_name)
                  return (
                    <div
                      key={e.id}
                      onClick={ev => { ev.stopPropagation(); openDetail(e) }}
                      className="cursor-pointer rounded-lg border-l-[3px] bg-white p-2 shadow-sm transition-shadow hover:shadow"
                      style={{ borderLeftColor: aColor }}
                      title={e.notes ?? undefined}
                    >
                      <div className="flex items-center gap-1">
                        <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full" style={{ background: aColor }} />
                        <p className="text-xs font-semibold leading-snug text-slate-800">{e.title}<Dots ids={e.participant_ids} members={members} /></p>
                      </div>
                      <p className="mt-0.5 text-[10px] text-slate-400">
                        {e.start_time === e.end_time
                          ? fmtTime(e.start_time)
                          : `${fmtTime(e.start_time)}–${fmtTime(e.end_time)}`} · {e.profiles?.full_name ?? '—'}
                        <span className={`ml-1 rounded px-1 py-0.5 ${meta.cls}`}>{meta.label}</span>
                      </p>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
      </div>
      ))}

      {/* ターム表示：4か月を月ごとに並べる */}
      {view === 'term' && (
        <div className="flex gap-1 border-b border-slate-200">
          {[0, 4, 8].map((startMonth, i) => {
            const active = termCursor.getMonth() === startMonth
            return (
              <button
                key={startMonth}
                type="button"
                onClick={() => setTermCursor(new Date(termCursor.getFullYear(), startMonth, 1))}
                className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${active ? 'border-brand-600 text-brand-600' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
              >
                第{i + 1}ターム<span className="ml-1 text-xs">（{startMonth + 1}〜{startMonth + 4}月）</span>
              </button>
            )
          })}
        </div>
      )}

      {view === 'term' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {termMonths.map(month => {
            const key = toISODate(month).slice(0, 7)
            const list = filtered.filter(e => e.event_date.startsWith(key))
            return (
              <div key={key} className="card p-3">
                <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-2">
                  <h3 className="font-semibold text-slate-900">{month.getMonth() + 1}月<span className="ml-2 text-xs font-normal text-slate-400">{list.length}件</span></h3>
                  <button type="button" className="text-xs text-brand-600" onClick={() => openNew(`${key}-01`)}>+ 追加</button>
                </div>
                <div className="max-h-[520px] space-y-2 overflow-y-auto">
                  {deadlines.filter(d => d.deadline_date.startsWith(key)).map(d => (
                    <div key={d.id}>
                      <p className="text-[11px] font-semibold text-red-600">{dayLabel(d.deadline_date)}</p>
                      <Deadlines list={[d]} />
                    </div>
                  ))}
                  {list.length === 0 && <p className="py-4 text-center text-xs text-slate-400">予定なし</p>}
                  {list.map(e => (
                    <div key={e.id}>
                      <p className={`text-[11px] font-semibold ${isRedDate(e.event_date) ? 'text-red-600' : 'text-slate-500'}`}>{dayLabel(e.event_date)}</p>
                      <EventChip e={e} members={members} onClick={() => openDetail(e)} />
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* 今後の予定リスト */}
      {(view === 'week' || view === 'month') && (
      <div className="card p-5">
        <h3 className="mb-4 font-semibold text-slate-900">{view === 'month' ? '今月の自分の予定' : '今週の自分の予定'}</h3>
        {loading && <p className="py-8 text-center text-sm text-slate-400">読み込み中...</p>}
        {!loading && myEvents.length === 0 && (
          <p className="py-8 text-center text-sm text-slate-400">{view === 'month' ? 'この月の予定はありません' : 'この週の予定はありません'}</p>
        )}
        <div className="space-y-2">
          {myEvents.map(e => {
            const meta = CATEGORY_META[e.category]
            const aColor = assigneeColor(e.profiles?.full_name)
            return (
              <div key={e.id} onClick={() => openDetail(e)} className="flex cursor-pointer items-center gap-3 rounded-xl p-2.5 transition-colors hover:bg-slate-50">
                <div className="h-10 w-1 flex-shrink-0 rounded-full" style={{ background: aColor }} />
                <div className="flex-1">
                  <p className="text-sm font-medium text-slate-800">{e.title}<Dots ids={e.participant_ids} members={members} /></p>
                  <p className="text-xs text-slate-400">
                    {e.event_date.slice(5).replace('-', '/')}{' '}
                    {e.start_time === e.end_time
                      ? fmtTime(e.start_time)
                      : `${fmtTime(e.start_time)}–${fmtTime(e.end_time)}`}
                  </p>
                </div>
                <span className={`badge text-xs ${meta.cls}`}>{meta.label}</span>
                <span className="flex w-20 flex-shrink-0 items-center justify-end gap-1.5 text-right text-xs text-slate-500">
                  <span className="h-2 w-2 flex-shrink-0 rounded-full" style={{ background: aColor }} />
                  <span className="truncate">{e.profiles?.full_name ?? '—'}</span>
                </span>
              </div>
            )
          })}
        </div>
      </div>
      )}

      {/* 予定追加モーダル */}
      <Modal title={form?.id ? '予定を編集' : '予定を追加'} open={form !== null} onClose={() => setForm(null)}>
        <form key={form ? `${form.id ?? 'new'}-${form.date}-${form.userId}` : 'closed'} onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700">件名 *</label>
            <input name="title" required defaultValue={form?.event?.title} className="input" placeholder="例: 山田製作所 打ち合わせ" />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">日付 *</label>
              <input name="event_date" type="date" required defaultValue={form?.date ?? today} className="input" />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">カテゴリ</label>
              <select name="category" disabled={!!form?.event?.google_event_id} className="input" defaultValue={form?.event?.category ?? 'meeting'}>
                {Object.entries(CATEGORY_META).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-sm font-medium text-slate-700">担当者</label>
              <select name="assigned_user_id" disabled={!!form?.event?.google_event_id} className="input" defaultValue={form?.userId ?? ''}>
                <option value="">自分</option>
                {members.map(m => <option key={m.id} value={m.id}>{m.full_name}</option>)}
              </select>
              <p className="mt-1 text-xs text-slate-400">担当者には、予定の当日朝8:00のLINEでお知らせが届きます。</p>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">開始 *</label>
              <input name="start_time" type="time" required defaultValue={form?.event ? fmtTime(form.event.start_time) : '10:00'} className="input" />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">終了</label>
              <input name="end_time" type="time" defaultValue={form?.event ? fmtTime(form.event.end_time) : '11:00'} className="input" />
            </div>
          </div>
          <div>
            <p className="mb-1.5 text-sm font-medium text-slate-700">参加メンバー</p>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {rowMembers.map(m => (
                <label key={m.id} className="flex items-center gap-1.5 text-sm text-slate-700">
                  <input type="checkbox" name="participant_ids" value={m.id} defaultChecked={form?.event?.participant_ids?.includes(m.id)} />
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: assigneeColor(m.full_name) }} />
                  {m.full_name}
                </label>
              ))}
            </div>
          </div>
          {!form?.id && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700">繰り返し</label>
                <select className="input" value={repeat} onChange={e => setRepeat(e.target.value)}>
                  {Object.entries(REPEATS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </select>
              </div>
              {repeat !== 'none' && (
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700">繰り返しの終了日 *</label>
                  <input name="repeat_until" type="date" required className="input" />
                </div>
              )}
            </div>
          )}
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700">メモ</label>
            <textarea name="notes" disabled={!!form?.event?.google_event_id} rows={2} defaultValue={form?.event?.notes ?? ''} className="input" />
          </div>
          {form?.event?.google_event_id && (
            <p className="text-xs text-slate-400">Googleカレンダーの予定は、件名・日時・参加メンバーを変更できます（参加メンバーはこのシステムだけに記録します）。</p>
          )}
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <button type="button" className="btn-secondary text-sm" onClick={() => setForm(null)}>キャンセル</button>
            <button type="submit" disabled={saving} className="btn-primary text-sm">
              {saving ? '保存中...' : '保存する'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal title={detail?.title ?? ''} open={detail !== null} onClose={() => setDetail(null)}>
        {detail && (
          <div className="space-y-3 text-sm text-slate-700">
            <p>{dayLabel(detail.event_date)} {timeLabel(detail)}</p>
            <p>担当：{detail.profiles?.full_name ?? '—'}　／　{CATEGORY_META[detail.category].label}</p>
            {detail.participant_ids?.length > 0 && (
              <p>参加<Dots ids={detail.participant_ids} members={members} />　{members.filter(m => detail.participant_ids.includes(m.id)).map(m => m.full_name).join('、')}</p>
            )}
            {detail.notes && <p className="whitespace-pre-wrap text-slate-500">{detail.notes}</p>}
            {detail.google_event_id && (
              <p className="border-t border-slate-100 pt-3 text-xs text-slate-400">Googleカレンダーの予定です。編集・削除はGoogleカレンダーにも反映されます。</p>
            )}
            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              {detail.series_id && !detail.google_event_id && (
                <button type="button" className="btn-secondary text-sm" onClick={() => handleDelete(detail, true)}>これ以降すべて削除</button>
              )}
              <button type="button" className="btn-secondary text-sm" onClick={() => handleDelete(detail)}>{detail.series_id ? 'この日だけ削除' : '削除'}</button>
              <button type="button" className="btn-primary text-sm" onClick={() => openEdit(detail)}>編集</button>
            </div>
          </div>
        )}
      </Modal>

      <Modal title={dayList ? `${dayLabel(dayList.date)}の予定` : ''} open={dayList !== null} onClose={() => setDayList(null)}>
        <div className="space-y-1.5">
          {dayList && filtered
            .filter(e => e.event_date === dayList.date && (!dayList.userId || e.assigned_user_id === dayList.userId))
            .map(e => <EventChip key={e.id} e={e} members={members} onClick={() => openDetail(e)} />)}
        </div>
      </Modal>
    </div>
  )
}
