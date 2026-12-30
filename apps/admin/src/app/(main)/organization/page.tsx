'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { CSS } from '@dnd-kit/utilities'
import { PageHeader } from '@/components/layout/PageHeader'
import { createClient } from '@/lib/supabase'

const OWNER_ID = '488407d5-a0d2-4c49-a4ac-93fac2bbaab8' // 堂本さん。内容の編集はこの人だけ
// カードの移動と保存だけできる人（DB側のRLSでも、書き込みは堂本さんとこの人たちに制限）
const MOVER_IDS = [
  'df64943f-51dc-4a2f-835a-71a550feeab8', // 栗原淳さん
  'e3728f26-0ed5-49b7-b3d9-1dd82c768674', // 和家智也さん
]

type Card = { id: string; name: string; duty: string; zone: string }
type Job = { id: string; name: string; detail: string } // ほしい人材（求人カード）。札は同じ名前のカード
type Chart = { scope: { s: string[]; c: string[] }; cards: Card[]; roles?: Record<string, string>; partners?: { id: string; name: string }[]; jobs?: Job[] }

// 補助金事業部は部門ごとの列で表示する（[枠のID, 見出し]）
const DEPARTMENTS = [
  { key: 'sales', name: '営業部門', head: '責任者：堂本', bg: 'bg-sky-100', color: 'bg-sky-700', border: '!border-l-sky-700', text: 'text-sky-700',
    positions: [['s-planning', '営業企画'], ['s-marketing', 'マーケティング'], ['s-sales', '営業'], ['s-agency', '代理店管理'], ['s-case', '代理店の案件対応'], ['s-first', '初回面談']] },
  { key: 'docs', name: '資料作成部門', head: '責任者：栗原淳', bg: 'bg-emerald-100', color: 'bg-emerald-700', border: '!border-l-emerald-700', text: 'text-emerald-700',
    positions: [['s-docs', '責任者'], ['s-member', '申請書類の作成'], ['s-support', 'サポート'], ['s-adopt', '採択管理'], ['s-after', '採択後サポート']] },
  { key: 'loan', name: '融資サポート', head: null, bg: 'bg-amber-100', color: 'bg-amber-700', border: '!border-l-amber-700', text: 'text-amber-700',
    positions: [['s-loan', '融資の担当']] },
]
const LEAD: [string, string] = ['lead', '責任者']
const STAFF: [string, string] = ['staff', '担当者']
const MEMBER: [string, string] = ['member', 'メンバー']
const CREATIVE: [string, string][] = [LEAD, ['director', '制作ディレクター'], ['designer', 'デザイナー・コーダー'], ['maintenance', '保守・サポート担当'], ['system', 'システム開発担当'], STAFF, MEMBER]

// 代表の直下に置く全社の役割
const COMPANY: [string, string][] = [
  ['finance', '財務担当'], ['billing', '経理・請求担当'], ['marketing', 'マーケティング担当'], ['compliance', 'コンプライアンス担当'], ['info', '情報管理担当'], ['ga', '総務・労務担当'], ['hr', '採用・教育担当'], ['newbiz', '新規事業'],
]

// 全社の役割は3つのグループに色分けして表示する
const COMPANY_GROUPS = [
  { name: 'お金・総務', bg: 'bg-indigo-100', color: 'bg-indigo-700', border: '!border-l-indigo-700', text: 'text-indigo-700', ids: ['finance', 'billing', 'ga'] },
  { name: '成長・人づくり', bg: 'bg-pink-100', color: 'bg-pink-700', border: '!border-l-pink-700', text: 'text-pink-700', ids: ['marketing', 'hr', 'newbiz'] },
  { name: '守り・情報', bg: 'bg-slate-200', color: 'bg-slate-600', border: '!border-l-slate-600', text: 'text-slate-700', ids: ['compliance', 'info'] },
]

const DEFAULT_SCOPE: Chart['scope'] = {
  s: ['補助金の相談・制度の選定', '事業計画書の作成と申請の支援', '採択管理（交付申請・実績報告サポート）', '融資サポート', '代理店管理（紹介先との連携を含む）'],
  c: ['ホームページ制作', 'SEO支援・保守', 'コラム・LP・チラシの制作', 'ウェブ集客の相談'],
}
// ポジションごとの業務内容（初期案）
const DEFAULT_ROLES: Record<string, string> = {
  'top': '経営方針の決定・全体の管理',
  'finance': '資金繰り・入出金の確認・会計事務所との連携',
  'compliance': '法令・公募要領の遵守確認、個人情報の管理、社内ルールの整備',
  'sales': '新規開拓、商談、受注までのフォロー',
  'billing': '請求書の発行、入金の確認、支払い',
  'info': '顧客情報、社内システム、パスワードの管理',
  'ga': '契約書、社会保険、備品の管理',
  'hr': '採用活動、研修、育成',
  'seminar': 'ウェビナー・セミナーの企画と運営',
  'c-director': '制作の進行管理、お客様との調整',
  'c-designer': 'デザイン、サイトの構築',
  'c-maintenance': '公開後の更新、サーバーの保守、問い合わせ対応',
  'c-system': '社内システム・お客様向けシステムの開発と改修',
  'newbiz': '新しいサービスの企画・立ち上げ',
  's-lead': '事業部の方針と全体の責任',
  's-goal': '件数・売上・採択率の目標設定と、進み具合の確認',
  's-planning': '営業方針と施策の企画、提携先の開拓',
  's-marketing': '広告・DM配信・LP・コラムによる集客と数値の確認',
  's-sales': '代理店・見込み客への営業、商談、提案',
  's-agency': '代理店の募集・契約、連絡、紹介料の支払い',
  's-case': '紹介案件の相談対応、制度の提案、受注',
  's-first': '問い合わせ対応、初回のヒアリング、ヒアリングシートの記入',
  's-docs': '担当者の振り分け、内容の確認、期限と品質の管理',
  's-member': '事業計画書の作成、修正、お客様への確認',
  's-support': '必要書類の収集、入力、進捗の記録',
  's-adopt': '採択結果の確認、交付申請の期限管理',
  's-after': '交付申請、実績報告、補助金請求の支援',
  's-loan': '融資の相談、金融機関との調整',
  'c-lead': '制作の方針・品質と納期の管理',
  'marketing': '集客・SEO・コラムや広告の企画と数値の確認',
  'c-staff': '担当案件の制作・お客様対応',
  'c-member': '制作・更新・保守の作業',
}
// 最初の配置（仮）。一度保存したあとは保存した内容を使う
const DEFAULT_PLACE: Record<string, [string, string]> = {
  [OWNER_ID]: ['top', '代表・全体統括'],
  'df64943f-51dc-4a2f-835a-71a550feeab8': ['s-lead', '補助金の案件担当'],
  '5da5ee10-52f2-4864-9212-b12a8f421094': ['s-member', '補助金の案件担当'],
  'f91ce16b-e9ff-43a9-bd7f-08477e90a1f5': ['c-member', 'WEB案件担当'],
}

// 札をクリックして選び、移したい枠をクリックすると移動する（ドラッグでも移動できる）
function CardView({ card, movable, editable, selected, movingFrom, onSelect, onRename, onCopy, onRemove }: {
  card: Card; movable: boolean; editable: boolean; selected: boolean; movingFrom: string | null
  onSelect: () => void; onRename: (name: string) => void; onCopy: () => void; onRemove: () => void
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: card.id, disabled: !movable })
  const job = card.name.startsWith('求人')
  const color = job
    ? (selected ? 'border-rose-700 bg-rose-700 text-white' : 'border-dashed border-rose-600 bg-rose-50 text-rose-700')
    : (selected ? 'border-sky-600 bg-sky-600 text-white' : 'border-slate-300 bg-white text-slate-900')
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform) }}
      className={`inline-flex max-w-full items-center gap-1 rounded-full border px-3 py-0.5 shadow-sm ${color} ${isDragging ? 'relative z-10 opacity-80' : ''}`}>
      <button {...(movable ? { ...attributes, ...listeners } : {})} disabled={!movable}
        className={`truncate text-xs font-semibold ${movable ? 'cursor-pointer touch-none' : ''}`}
        onClick={e => {
          if (movingFrom !== null && movingFrom !== card.zone) return // 別の枠の札なら、その枠へ移す
          e.stopPropagation()
          onSelect()
        }}>{card.name}</button>
      {editable && selected && (
        <span className="flex gap-1 text-xs" onClick={e => e.stopPropagation()}>
          <button onClick={() => { const name = prompt('名前を入力', card.name)?.trim(); if (name) onRename(name) }} title="名前を変える" aria-label={`${card.name}の名前を変える`}>✎</button>
          <button onClick={onCopy} title="コピー（兼務）" aria-label={`${card.name}のカードをコピー`}>⧉</button>
          <button onClick={onRemove} title="外す" aria-label={`${card.name}のカードを外す`}>×</button>
        </span>
      )}
    </div>
  )
}

// card は補助金事業部の枠（左寄せ）。指定しなければ中央寄せの枠
function Zone({ id, label, className = '', card = false, labelClass = 'text-slate-700', duty, onDuty, names, onAdd, onPick, children }: {
  id: string; label: string; className?: string; card?: boolean; labelClass?: string; duty: string; onDuty?: (v: string) => void
  names?: string[]; onAdd?: (name: string) => void; onPick?: () => void; children: ReactNode
}) {
  const { setNodeRef, isOver } = useDroppable({ id })
  const align = card ? '' : 'text-center'
  return (
    <div className={`p-2 bg-white ${card ? 'rounded-lg' : 'rounded-xl border-2'} ${className}`}>
      <p className={`text-sm font-semibold ${align} ${labelClass}`}>{label}</p>
      {onDuty ? (
        <textarea className={`mb-1 w-full resize-none rounded bg-transparent px-1 text-xs text-slate-500 hover:bg-slate-50 focus:bg-slate-50 ${align}`} rows={card ? 3 : 2} value={duty} placeholder="業務内容を入力" aria-label={`${label}の業務内容`} onChange={e => onDuty(e.target.value)} />
      ) : (
        duty && <p className={`mb-1 text-xs text-slate-500 ${align}`}>{duty}</p>
      )}
      <div ref={setNodeRef} onClick={onPick}
        className={`flex flex-wrap content-start items-center gap-2 rounded-lg border border-dashed p-1 min-h-[2.5rem] ${card ? '' : 'justify-center'} ${isOver || onPick ? 'cursor-pointer border-sky-500 bg-sky-50' : 'border-slate-200'}`}>
        {children}
      </div>
      {onAdd && (
        <select className={`mt-1 w-full rounded border border-slate-200 bg-white py-0.5 text-xs text-slate-500 ${align}`} value="" aria-label={`${label}に追加`}
          onChange={e => onAdd(e.target.value)}>
          <option value="" disabled>＋追加</option>
          {names?.map(n => <option key={n} value={n}>{n}</option>)}
          <option value="名前">新しい名前を入力</option>
        </select>
      )}
    </div>
  )
}

// 代表と全社の役割の枠。高さを抑えるため「役割名・名前・＋」を1行、業務内容を1行にする。dark は代表の横長の帯
function MiniZone({ id, label, className = '', labelClass = 'text-slate-700', dark = false, bar = false, roomy = false, duty, onDuty, names, onAdd, onPick, children }: {
  id: string; label: string; className?: string; labelClass?: string; dark?: boolean; bar?: boolean; roomy?: boolean; duty: string; onDuty?: (v: string) => void
  names?: string[]; onAdd?: (name: string) => void; onPick?: () => void; children: ReactNode
}) {
  const { setNodeRef, isOver } = useDroppable({ id })
  const dutyColor = dark ? 'text-slate-300 focus:bg-slate-700' : 'text-slate-500 focus:bg-slate-100'
  const row = dark || bar // 役割名・業務内容・名前を横一列にする
  return (
    <div ref={setNodeRef} onClick={onPick}
      className={`flex rounded-md border ${roomy || bar ? 'px-2.5 py-1.5' : 'px-2 py-0.5'} ${row ? 'items-center gap-3' : 'flex-col'} ${dark ? 'bg-slate-800' : 'bg-white'} ${isOver || onPick ? 'cursor-pointer border-sky-500 ring-2 ring-sky-300' : 'border-transparent'} ${className}`}>
      <div className={`flex min-h-[1.75rem] items-center gap-1.5 ${row ? '' : 'flex-wrap'}`}>
        <p className={`mr-auto whitespace-nowrap text-sm font-semibold ${labelClass}`}>{label}</p>
        {!row && children}
        {!row && onAdd && <AddSelect label={label} names={names} onAdd={onAdd} />}
      </div>
      {onDuty ? (roomy ? (
        <textarea className={`w-full resize-none rounded bg-transparent text-xs leading-relaxed [field-sizing:content] ${dutyColor}`} rows={1} value={duty} placeholder="業務内容を入力" aria-label={`${label}の業務内容`}
          onClick={e => e.stopPropagation()} onChange={e => onDuty(e.target.value)} />
      ) : (
        <input className={`min-w-0 flex-1 truncate rounded bg-transparent text-xs ${dutyColor}`} value={duty} title={duty} placeholder="業務内容を入力" aria-label={`${label}の業務内容`}
          onClick={e => e.stopPropagation()} onChange={e => onDuty(e.target.value)} />
      )) : (
        <p className={`min-w-0 flex-1 text-xs ${roomy ? 'leading-relaxed' : 'truncate'} ${dutyColor}`} title={duty}>{duty}</p>
      )}
      {row && <div className="flex flex-wrap items-center gap-1.5">{children}{onAdd && <AddSelect label={label} names={names} onAdd={onAdd} />}</div>}
    </div>
  )
}

function AddSelect({ label, names, onAdd }: { label: string; names?: string[]; onAdd: (name: string) => void }) {
  return (
    <select className="w-9 rounded border border-slate-200 bg-white text-xs text-slate-400" value="" aria-label={`${label}に追加`}
      onClick={e => e.stopPropagation()} onChange={e => onAdd(e.target.value)}>
      <option value="" disabled>＋</option>
      {names?.map(n => <option key={n} value={n}>{n}</option>)}
      <option value="名前">新しい名前を入力</option>
    </select>
  )
}

export default function OrganizationPage() {
  const thisYear = new Date().getFullYear()
  const [years, setYears] = useState<Record<string, Chart> | null>(null) // 年度（1〜12月）ごとの組織図
  const [year, setYear] = useState(thisYear)
  const chart = years?.[year] ?? null
  // コピー元は、表示中の年度より前で一番新しい年度。なければ一番古い年度
  const saved = Object.keys(years ?? {}).map(Number).sort((a, b) => a - b)
  const source = saved.filter(y => y < year).pop() ?? saved[0]
  const [editable, setEditable] = useState(false)
  const [movable, setMovable] = useState(false)
  const [savedAt, setSavedAt] = useState<string | null>(null) // 読み込んだ内容の保存日時
  const [dirty, setDirty] = useState(false)
  const [tab, setTab] = useState<'inside' | 'partners'>('inside')
  const [message, setMessage] = useState('')
  const [showCreative, setShowCreative] = useState(true) // クリエイティブ事業部の開閉
  const [openJob, setOpenJob] = useState<string | null>(null) // 内容を開いている求人カード
  const [picked, setPicked] = useState<string | null>(null) // クリックで選んでいる札
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))

  useEffect(() => {
    const load = async () => {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      setEditable(user?.id === OWNER_ID)
      setMovable(user?.id === OWNER_ID || MOVER_IDS.includes(user?.id ?? ''))
      const { data: row, error } = await supabase.from('org_chart').select('data, updated_at').maybeSingle()
      if (error) throw error
      setSavedAt(row?.updated_at ?? null)
      const stored = row?.data as (Partial<Chart> & { years?: Record<string, Chart> }) | undefined
      if (stored?.years) return setYears(stored.years)
      // 年度に分ける前に保存した内容は、今年の分として扱う
      if (stored?.cards) return setYears({ [thisYear]: stored as Chart })
      const { data: people, error: peopleError } = await supabase.from('profiles').select('id, full_name').eq('is_active', true).order('created_at')
      if (peopleError) throw peopleError
      setYears({
        [thisYear]: {
          ...stored,
          scope: DEFAULT_SCOPE,
          cards: (people ?? []).map(p => ({ id: p.id, name: p.full_name, zone: DEFAULT_PLACE[p.id]?.[0] ?? 'pool', duty: DEFAULT_PLACE[p.id]?.[1] ?? '' })),
        },
      })
    }
    load().catch(e => setMessage(`読み込みに失敗しました：${e.message}`))
  }, [thisYear])

  const update = (fn: (c: Chart) => Chart) => { setYears(all => (all?.[year] ? { ...all, [year]: fn(all[year]) } : all)); setDirty(true); setMessage('') }
  const copyYear = () => { setYears(all => (all && source !== undefined ? { ...all, [year]: structuredClone(all[source]!) } : all)); setDirty(true); setMessage('') }
  const patch = (id: string, p: Partial<Card>) => update(c => ({ ...c, cards: c.cards.map(x => (x.id === id ? { ...x, ...p } : x)) }))
  const onDragEnd = ({ active, over }: DragEndEvent) => { if (over) patch(String(active.id), { zone: String(over.id) }) }

  const save = async () => {
    const table = createClient().from('org_chart')
    const next = { data: { years }, updated_at: new Date().toISOString() }
    const { data: rows, error } = savedAt
      ? await table.update(next).eq('id', 1).eq('updated_at', savedAt).select('updated_at')
      : await table.insert({ id: 1, ...next }).select('updated_at')
    if (error) return setMessage(`保存に失敗しました：${error.message}`)
    if (!rows?.length) return setMessage('ほかの人が先に保存したため、保存できませんでした。ページを読み込み直してから、もう一度変更してください。')
    setSavedAt(rows[0]!.updated_at)
    setDirty(false)
    setMessage('保存しました')
  }

  const pickedCard = chart?.cards.find(c => c.id === picked)
  const moveTo = (zone: string) => (pickedCard && pickedCard.zone !== zone
    ? () => { patch(pickedCard.id, { zone }); setPicked(null) }
    : undefined)
  const dutyProps = (zone: string) => ({
    duty: chart?.roles?.[zone] ?? DEFAULT_ROLES[zone] ?? '',
    onDuty: editable ? (v: string) => update(c => ({ ...c, roles: { ...c.roles, [zone]: v } })) : undefined,
    names: Array.from(new Set((chart?.cards ?? []).map(c => c.name))),
    onAdd: editable ? (name: string) => update(c => ({ ...c, cards: [...c.cards, { id: crypto.randomUUID(), name, duty: '', zone }] })) : undefined,
    onPick: moveTo(zone),
  })
  const cardView = (c: Card) => (
    <CardView key={c.id} card={c} movable={movable} editable={editable} selected={picked === c.id} movingFrom={pickedCard?.zone ?? null}
      onSelect={() => setPicked(p => (p === c.id ? null : c.id))}
      onRename={name => patch(c.id, { name })}
      onCopy={() => { update(ch => ({ ...ch, cards: [...ch.cards, { ...c, id: crypto.randomUUID() }] })); setPicked(null) }}
      onRemove={() => { update(ch => ({ ...ch, cards: ch.cards.filter(x => x.id !== c.id) })); setPicked(null) }} />
  )
  const cardsIn = (zone: string) => chart!.cards.filter(c => c.zone === zone).map(cardView)
  // どの枠にもない札（枠を作り替えた場合など）は未配置に表示する
  const zones = new Set<string>(['top', 'pool', 's-lead', 's-goal', ...COMPANY.map(([id]) => id), ...CREATIVE.map(([key]) => `c-${key}`),
    ...DEPARTMENTS.flatMap(d => d.positions.map(([id]) => id!)), ...(chart?.partners ?? []).map(p => p.id)])
  const unplaced = () => chart!.cards.filter(c => c.zone === 'pool' || !zones.has(c.zone)).map(cardView)

  const addJob = () => update(c => {
    const used = new Set((c.jobs ?? []).map(j => j.name))
    let n = 0
    while (used.has(`求人${String.fromCharCode(65 + n)}`)) n++
    const name = `求人${String.fromCharCode(65 + n)}`
    return {
      ...c,
      jobs: [...(c.jobs ?? []), { id: crypto.randomUUID(), name, detail: '職種：\n経験：　稼働：　条件：' }],
      cards: [...c.cards, { id: crypto.randomUUID(), name, duty: '', zone: 'pool' }],
    }
  })

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="組織図" description="事業部ごとの役割と業務範囲" />
      <div className="flex items-center gap-3">
        <button className="btn-secondary text-sm" onClick={() => setYear(y => y - 1)}>← {year - 1}年度</button>
        <span className="text-sm font-semibold text-slate-700">{year}年度</span>
        <button className="btn-secondary text-sm" onClick={() => setYear(y => y + 1)}>{year + 1}年度 →</button>
      </div>
      {years && !chart && (
        <div className="flex flex-wrap items-center gap-3 text-sm text-slate-500">
          {year}年度の組織図はまだありません。
          {editable && <button className="btn-primary text-sm" onClick={copyYear}>{source}年度をコピーして作る</button>}
        </div>
      )}
      {movable && chart && (
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn-primary text-sm" disabled={!dirty} onClick={save}>保存</button>
          {editable && <button className="btn-secondary text-sm" onClick={() => update(c => ({ ...c, cards: [...c.cards, { id: crypto.randomUUID(), name: '名前', duty: '', zone: 'pool' }] }))}>＋カードを追加（兼務もこれで）</button>}
          {dirty && <span className="text-xs text-amber-600">未保存の変更があります</span>}
        </div>
      )}
      <div className="flex gap-1 border-b border-slate-200">
        {([['inside', '社内組織'], ['partners', '関係会社']] as const).map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)}
            className={`px-4 py-2 text-sm font-semibold ${tab === key ? 'border-b-2 border-brand-600 text-brand-700' : 'text-slate-500'}`}>{label}</button>
        ))}
      </div>
      {message && <p className="text-sm text-slate-600">{message}</p>}
      {!years && !message && <p className="text-sm text-slate-400">読み込み中…</p>}

      {chart && tab === 'inside' && (
        <DndContext sensors={sensors} onDragEnd={onDragEnd}>
          {movable && <p className="text-xs text-slate-500">名前をクリックしてから移したい枠をクリックすると移動します。{editable && '選んでいる札の ✎ で名前の変更、⧉ でコピー（兼務）、× で取り外しができます。'}変えたあとは「保存」を押してください。</p>}
          <div className="overflow-x-auto pb-2">
            <div className="min-w-[62rem]">
              <MiniZone id="top" {...dutyProps('top')} label="代表" dark labelClass="text-white" className="mx-auto max-w-xl">{cardsIn('top')}</MiniZone>
              <div className="mx-auto h-2 w-0.5 bg-slate-500" />
              <p className="mb-1 text-center text-xs text-slate-400">全社の役割（代表直轄）</p>
              <div className="grid grid-cols-3 items-start gap-2">
                {COMPANY_GROUPS.map(g => (
                  <div key={g.name} className={`flex flex-col gap-1 rounded-lg p-1 ${g.bg}`}>
                    <h3 className={`rounded-md py-0.5 text-center text-xs font-semibold text-white ${g.color}`}>{g.name}</h3>
                    {g.ids.map(id => (
                      <MiniZone key={id} id={id} {...dutyProps(id)} label={COMPANY.find(c => c[0] === id)![1]} labelClass={g.text} className={`border-l-4 ${g.border}`}>{cardsIn(id)}</MiniZone>
                    ))}
                  </div>
                ))}
              </div>
              <div className="mx-auto h-5 w-0.5 bg-slate-500" />

              <div className={`grid items-start ${showCreative ? 'grid-cols-[minmax(0,3fr)_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)_9rem]'}`}>
                <div className="relative px-2 pt-5">
                  {/* 代表から2つの事業部へ分かれる線 */}
                  <div className="absolute left-1/2 right-0 top-0 h-0.5 bg-slate-500" />
                  <div className="absolute left-1/2 top-0 h-5 w-0.5 -translate-x-1/2 bg-slate-500" />
              <h2 className="rounded-xl bg-sky-900 py-2.5 text-center font-semibold text-white">補助金事業部</h2>
              <div className="mt-2 flex flex-col gap-2">
                <MiniZone id="s-lead" {...dutyProps('s-lead')} label="補助金事業部 責任者" bar className="border-l-4 !border-l-sky-900">{cardsIn('s-lead')}</MiniZone>
                <MiniZone id="s-goal" {...dutyProps('s-goal')} label="進捗・目標管理" bar className="border-l-4 !border-l-slate-500">{cardsIn('s-goal')}</MiniZone>
                <div className="grid grid-cols-3 items-start gap-3">
                  {DEPARTMENTS.map(d => (
                    <div key={d.key} className={`flex flex-col gap-2 rounded-xl p-2 ${d.bg}`}>
                      <div className={`rounded-lg py-2 text-center font-semibold text-white ${d.color}`}>
                        <h3>{d.name}</h3>
                        {d.head && (editable ? (
                          <input className="w-full bg-transparent text-center text-xs" aria-label={`${d.name}の責任者`} value={chart.roles?.[`head-${d.key}`] ?? d.head}
                            onChange={e => update(c => ({ ...c, roles: { ...c.roles, [`head-${d.key}`]: e.target.value } }))} />
                        ) : (
                          <p className="text-xs">{chart.roles?.[`head-${d.key}`] ?? d.head}</p>
                        ))}
                      </div>
                      {d.positions.map(([id, label]) => (
                        <MiniZone key={id} id={id!} {...dutyProps(id!)} label={label!} roomy labelClass={d.text} className={`border-l-4 ${d.border}`}>{cardsIn(id!)}</MiniZone>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
                </div>
                <div className="relative px-2 pt-5">
                  {/* 代表から2つの事業部へ分かれる線 */}
                  <div className="absolute left-0 right-1/2 top-0 h-0.5 bg-slate-500" />
                  <div className="absolute left-1/2 top-0 h-5 w-0.5 -translate-x-1/2 bg-slate-500" />
                              <button className={`w-full rounded-xl bg-amber-700 py-2.5 text-center font-semibold text-white hover:bg-amber-800 ${showCreative ? '' : 'text-xs'}`}
                  aria-expanded={showCreative} onClick={() => setShowCreative(v => !v)}>
                  クリエイティブ事業部
                  <span className="block text-xs font-normal">{showCreative ? '▲ クリックで閉じる' : '▼ クリックで表示'}</span>
                </button>
                {showCreative && (<>
                <p className="mt-2 text-xs text-slate-400">業務範囲</p>
                {editable ? (
                  <textarea className="input w-full text-xs" rows={Math.max(chart.scope.c.length, 3)} value={chart.scope.c.join('\n')}
                    onChange={e => update(c => ({ ...c, scope: { ...c.scope, c: e.target.value.split('\n') } }))} />
                ) : (
                  <ul className="list-disc rounded-lg bg-slate-100 py-2 pl-6 pr-3 text-sm text-slate-700">
                    {chart.scope.c.filter(t => t.trim()).map((t, n) => <li key={n}>{t}</li>)}
                  </ul>
                )}
                <div className="mt-2 flex flex-col gap-2">
                  {CREATIVE.map(([key, label]) => (
                    <MiniZone key={key} id={`c-${key}`} {...dutyProps(`c-${key}`)} label={label} roomy labelClass="text-amber-700" className="border-l-4 !border-l-amber-700">{cardsIn(`c-${key}`)}</MiniZone>
                  ))}
                </div>
                </>)}
                </div>
              </div>

              <div className="mt-6"><Zone id="pool" duty="" label="未配置" onPick={moveTo('pool')} className="border-slate-200">{unplaced()}</Zone></div>

              <div className="mt-4">
                <div className="mb-2 flex items-center gap-3">
                  <h3 className="text-sm font-semibold text-rose-700">ほしい人材（求人カード）</h3>
                  {editable && <button className="btn-secondary text-xs" onClick={addJob}>＋求人カードを追加</button>}
                </div>
                <div className="grid grid-cols-4 items-start gap-3">
                  {(chart.jobs ?? []).map(job => (
                    <div key={job.id} className="rounded-md border border-dashed border-rose-300 bg-white px-2.5 py-1.5">
                      <div className="flex items-center gap-2">
                        <button className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={openJob === job.id}
                          onClick={() => setOpenJob(o => (o === job.id ? null : job.id))}>
                          <span className="whitespace-nowrap text-xs font-semibold text-rose-700">{job.name}</span>
                          <span className="truncate text-xs text-slate-600">{job.detail.split('\n')[0]!.replace(/^職種：/, '') || '職種を入力'}</span>
                        </button>
                        {editable && (
                          <button className="text-xs text-slate-400 hover:text-rose-600" aria-label={`${job.name}を削除`}
                            onClick={() => { if (confirm(`${job.name}を削除しますか？`)) update(c => ({ ...c, jobs: c.jobs?.filter(j => j.id !== job.id), cards: c.cards.filter(x => x.name !== job.name) })) }}>×</button>
                        )}
                      </div>
                      {openJob === job.id && (editable ? (
                        <textarea className="mt-1 w-full resize-none rounded bg-slate-50 px-1 text-xs text-slate-600" rows={4} value={job.detail} aria-label={`${job.name}の内容`}
                          onChange={e => update(c => ({ ...c, jobs: c.jobs?.map(j => (j.id === job.id ? { ...j, detail: e.target.value } : j)) }))} />
                      ) : (
                        <p className="mt-1 whitespace-pre-line text-xs text-slate-600">{job.detail}</p>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </DndContext>
      )}

      {chart && tab === 'partners' && (
        <DndContext sensors={sensors} onDragEnd={onDragEnd}>
          <div className="overflow-x-auto pb-2">
            <div className="min-w-[46rem]">
              <div className="mx-auto w-64 rounded-xl bg-slate-700 py-2.5 text-center font-semibold text-white">株式会社Salud</div>
              <div className="mx-auto h-5 w-0.5 bg-slate-500" />
              <div className="grid grid-cols-3 items-start gap-3">
                {(chart.partners ?? []).map(p => (
                  <div key={p.id}>
                    {editable && (
                      <input className="input mb-1 w-full text-center text-sm" value={p.name} aria-label="関係会社の名前"
                        onChange={e => update(c => ({ ...c, partners: c.partners?.map(x => (x.id === p.id ? { ...x, name: e.target.value } : x)) }))} />
                    )}
                    <Zone id={p.id} {...dutyProps(p.id)} label={p.name} className="border-emerald-700">{cardsIn(p.id)}</Zone>
                  </div>
                ))}
              </div>
              {!chart.partners?.length && <p className="text-center text-sm text-slate-400">関係会社は未登録です。</p>}
              {editable && (
                <button className="btn-secondary mt-3 text-sm" onClick={() => update(c => ({ ...c, partners: [...(c.partners ?? []), { id: crypto.randomUUID(), name: '会社名' }] }))}>＋関係会社を追加</button>
              )}
              <div className="mt-6"><Zone id="pool" duty="" label="未配置（社内組織のタブからも移せます）" onPick={moveTo('pool')} className="border-slate-200">{unplaced()}</Zone></div>
            </div>
          </div>
        </DndContext>
      )}
    </div>
  )
}
