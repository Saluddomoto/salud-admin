'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { CSS } from '@dnd-kit/utilities'
import { PageHeader } from '@/components/layout/PageHeader'
import { createClient } from '@/lib/supabase'

const OWNER_ID = '488407d5-a0d2-4c49-a4ac-93fac2bbaab8' // 堂本さん。編集はこの人だけ（DB側のRLSでも制限）

type Card = { id: string; name: string; duty: string; zone: string }
type Chart = { scope: { s: string[]; c: string[] }; cards: Card[]; roles?: Record<string, string>; partners?: { id: string; name: string }[] }

const DIVISIONS = [
  { key: 's' as const, name: '補助金事業部', head: 'bg-sky-900', border: 'border-sky-900' },
  { key: 'c' as const, name: 'クリエイティブ事業部', head: 'bg-amber-700', border: 'border-amber-700' },
]
const LEAD: [string, string] = ['lead', '責任者']
const STAFF: [string, string] = ['staff', '担当者']
const MEMBER: [string, string] = ['member', 'メンバー']
const POSITIONS: Record<'s' | 'c', [string, string][]> = {
  s: [LEAD, ['window', '補助金の窓口'], ['docs', '申請資料責任者'], ['adopt', '採択管理'], ['after', '採択後サポート担当'], ['agency', '代理店管理'], STAFF, MEMBER],
  c: [LEAD, ['director', '制作ディレクター'], ['designer', 'デザイナー・コーダー'], ['maintenance', '保守・サポート担当'], ['system', 'システム開発担当'], STAFF, MEMBER],
}

// 代表の直下に置く全社の役割
const COMPANY: [string, string][] = [
  ['sales', '営業担当'], ['finance', '財務担当'], ['billing', '経理・請求担当'], ['marketing', 'マーケティング担当'], ['seminar', 'セミナー担当'], ['compliance', 'コンプライアンス担当'], ['info', '情報管理担当'], ['ga', '総務・労務担当'], ['hr', '採用・教育担当'], ['newbiz', '新規事業'],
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
  's-after': '採択後の交付申請・実績報告・補助金請求の支援',
  'newbiz': '新しいサービスの企画・立ち上げ',
  's-lead': '補助金事業の方針・進捗と売上の管理',
  's-window': '問い合わせ対応・初回相談・制度の案内',
  's-docs': '申請書類の作成管理・内容確認・期限管理',
  's-adopt': '採択結果の確認、手続きの期限と進捗の管理',
  's-agency': '代理店との連絡・紹介案件と支払いの管理',
  's-staff': '担当案件の申請支援・お客様対応',
  's-member': '資料収集・入力などの申請サポート',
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

function CardView({ card, editable, onChange, onCopy, onRemove }: {
  card: Card; editable: boolean; onChange: (patch: Partial<Card>) => void; onCopy: () => void; onRemove: () => void
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: card.id, disabled: !editable })
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform) }}
      className={`inline-flex max-w-full items-center gap-0.5 rounded-md border border-slate-300 bg-white px-1.5 py-0.5 shadow-sm ${isDragging ? 'relative z-10 opacity-80' : ''}`}>
      {editable ? (
        <>
          <button {...attributes} {...listeners} className="cursor-grab touch-none text-xs text-slate-400" aria-label={`${card.name}を移動`}>⠿</button>
          <input className="min-w-0 rounded bg-transparent px-0.5 text-xs font-semibold text-slate-900 focus:bg-slate-50" style={{ width: `${Math.max(card.name.length, 2) + 1}em` }}
            value={card.name} aria-label="名前" onChange={e => onChange({ name: e.target.value })} />
          <button className="text-xs text-slate-400 hover:text-sky-600" onClick={onCopy} title="コピー" aria-label={`${card.name}のカードをコピー`}>⧉</button>
          <button className="text-xs text-slate-300 hover:text-rose-600" onClick={onRemove} title="外す" aria-label={`${card.name}のカードを外す`}>×</button>
        </>
      ) : (
        <span className="truncate text-xs font-semibold text-slate-900">{card.name}</span>
      )}
    </div>
  )
}

function Zone({ id, label, className = '', duty, onDuty, names, onAdd, children }: {
  id: string; label: string; className?: string; duty: string; onDuty?: (v: string) => void
  names?: string[]; onAdd?: (name: string) => void; children: ReactNode
}) {
  const { setNodeRef, isOver } = useDroppable({ id })
  return (
    <div className={`rounded-xl border-2 bg-white p-2 ${className}`}>
      <p className="text-center text-sm font-semibold text-slate-700">{label}</p>
      {onDuty ? (
        <textarea className="mb-1 w-full resize-none rounded px-1 text-center text-xs text-slate-500 focus:bg-slate-50" rows={2} value={duty} placeholder="業務内容を入力" onChange={e => onDuty(e.target.value)} />
      ) : (
        duty && <p className="mb-1 text-center text-xs text-slate-500">{duty}</p>
      )}
      <div ref={setNodeRef} className={`flex min-h-[2.5rem] items-start content-start flex-wrap justify-center gap-2 rounded-lg border border-dashed p-1 ${isOver ? 'border-sky-500 bg-sky-50' : 'border-slate-200'}`}>
        {children}
      </div>
      {onAdd && (
        <select className="mt-1 w-full rounded border border-slate-200 bg-white py-0.5 text-center text-xs text-slate-500" value="" aria-label={`${label}に追加`}
          onChange={e => onAdd(e.target.value)}>
          <option value="" disabled>＋追加</option>
          {names?.map(n => <option key={n} value={n}>{n}</option>)}
          <option value="名前">新しい名前を入力</option>
        </select>
      )}
    </div>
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
  const [dirty, setDirty] = useState(false)
  const [tab, setTab] = useState<'inside' | 'partners'>('inside')
  const [message, setMessage] = useState('')
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))

  useEffect(() => {
    const load = async () => {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      setEditable(user?.id === OWNER_ID)
      const { data: row, error } = await supabase.from('org_chart').select('data').maybeSingle()
      if (error) throw error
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
    const { error } = await createClient().from('org_chart').upsert({ id: 1, data: { years }, updated_at: new Date().toISOString() })
    if (error) return setMessage(`保存に失敗しました：${error.message}`)
    setDirty(false)
    setMessage('保存しました')
  }

  const dutyProps = (zone: string) => ({
    duty: chart?.roles?.[zone] ?? DEFAULT_ROLES[zone] ?? '',
    onDuty: editable ? (v: string) => update(c => ({ ...c, roles: { ...c.roles, [zone]: v } })) : undefined,
    names: Array.from(new Set((chart?.cards ?? []).map(c => c.name))),
    onAdd: editable ? (name: string) => update(c => ({ ...c, cards: [...c.cards, { id: crypto.randomUUID(), name, duty: '', zone }] })) : undefined,
  })
  const cardsIn = (zone: string) => chart!.cards.filter(c => c.zone === zone).map(c => (
    <CardView key={c.id} card={c} editable={editable} onChange={p => patch(c.id, p)}
      onCopy={() => update(ch => ({ ...ch, cards: [...ch.cards, { ...c, id: crypto.randomUUID() }] }))}
      onRemove={() => update(ch => ({ ...ch, cards: ch.cards.filter(x => x.id !== c.id) }))} />
  ))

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
      {editable && chart && (
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn-primary text-sm" disabled={!dirty} onClick={save}>保存</button>
          <button className="btn-secondary text-sm" onClick={() => update(c => ({ ...c, cards: [...c.cards, { id: crypto.randomUUID(), name: '名前', duty: '', zone: 'pool' }] }))}>＋カードを追加（兼務もこれで）</button>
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
          <div className="overflow-x-auto pb-2">
            <div className="min-w-[46rem]">
              <Zone id="top" {...dutyProps('top')} label="代表" className="mx-auto w-64 border-slate-600">{cardsIn('top')}</Zone>
              <div className="mx-auto h-5 w-0.5 bg-slate-500" />
              <p className="mb-1 text-center text-xs text-slate-400">全社の役割（代表直轄）</p>
              <div className="grid grid-cols-5 items-start gap-2">
                {COMPANY.map(([id, label]) => (
                  <Zone key={id} id={id} {...dutyProps(id)} label={label} className="border-slate-400">{cardsIn(id)}</Zone>
                ))}
              </div>
              <div className="mx-auto h-5 w-0.5 bg-slate-500" />
              <div className="grid grid-cols-2 items-start">
                {DIVISIONS.map((d, i) => (
                  <div key={d.key} className="relative px-4 pt-5">
                    {/* 代表から2つの事業部へ分かれる線 */}
                    <div className={`absolute top-0 h-0.5 bg-slate-500 ${i === 0 ? 'left-1/2 right-0' : 'left-0 right-1/2'}`} />
                    <div className="absolute left-1/2 top-0 h-5 w-0.5 -translate-x-1/2 bg-slate-500" />
                    <h2 className={`rounded-xl py-2.5 text-center font-semibold text-white ${d.head}`}>{d.name}</h2>
                    <p className="mb-1 mt-2 text-xs text-slate-400">業務範囲</p>
                    {editable ? (
                      <textarea className="input w-full text-sm" rows={Math.max(chart.scope[d.key].length, 3)} value={chart.scope[d.key].join('\n')}
                        onChange={e => update(c => ({ ...c, scope: { ...c.scope, [d.key]: e.target.value.split('\n') } }))} />
                    ) : (
                      <ul className="list-disc rounded-lg bg-slate-100 py-2 pl-6 pr-3 text-sm text-slate-700">
                        {chart.scope[d.key].filter(t => t.trim()).map((t, n) => <li key={n}>{t}</li>)}
                      </ul>
                    )}
                    {POSITIONS[d.key].map(([key, label]) => (
                      <div key={key}>
                        <div className="mx-auto h-5 w-0.5 bg-slate-500" />
                        <Zone id={`${d.key}-${key}`} {...dutyProps(`${d.key}-${key}`)} label={label} className={d.border}>{cardsIn(`${d.key}-${key}`)}</Zone>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              <div className="mt-6"><Zone id="pool" duty="" label="未配置" className="border-slate-200">{cardsIn('pool')}</Zone></div>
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
              <div className="mt-6"><Zone id="pool" duty="" label="未配置（社内組織のタブからも移せます）" className="border-slate-200">{cardsIn('pool')}</Zone></div>
            </div>
          </div>
        </DndContext>
      )}
    </div>
  )
}
