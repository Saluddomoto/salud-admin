'use client'

import { Fragment, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { PageHeader } from '@/components/layout/PageHeader'
import { ProfitLossTab } from '@/components/revenue/ProfitLossTab'
import { Modal } from '@/components/Modal'
import { TaxAmountInput } from '@/components/TaxAmountInput'
import { AgencyPayoutsPanel } from '@/components/AgencyPayoutsPanel'
import { useAuth } from '@/hooks/useAuth'
import {
  fetchRevenueLedger, insertRevenueEntry, updateRevenueEntry, deleteRevenueEntry,
  fetchProjects, updateProjectQuick, updateRevenueEntryQuick, formatAmount, formatDate, fetchCustomers,
  fetchRecurringContracts, insertRecurringContract, updateRecurringContract,
  deleteRecurringContract, syncRecurringContracts,
  fetchRevenueSettings, upsertRevenueSettings, fetchRevenueCategoryTargets, upsertRevenueCategoryTarget,
  type DbRevenueEntry, type DbProject, type RevenueEntryInput, type DbCustomer,
  type DbRecurringContract, type RecurringContractInput,
  type DbRevenueSettings, type DbRevenueCategoryTarget,
} from '@/lib/db'
import {
  REVENUE_CATEGORY_NAMES, categoriesForYear, categoryForDate, annualTargetAmount, BUSINESS_LINE_LABELS,
  EXPENSE_CATEGORIES, EXPENSE_VENDORS, businessLineOfCategory,
  type RevenueCategory, type RevenueBusinessLine,
} from '@/lib/revenueCategories'
import { deriveProjectRows, derivePipelineForecastRows, deriveFutureContractForecastRows, sumRowsByBusinessLine, type Row } from '@/lib/revenueRows'

const BUSINESS_LINES: RevenueBusinessLine[] = ['subsidy', 'web', 'other']

// Excel「入力_前提」シートの全体KGI相当のデフォルト値。revenue_settings に上書きが無い年はこれを使う。
const DEFAULT_SETTINGS = {
  annual_target_amount: 40_000_000,
  target_gross_margin_rate: 0.6,
  executive_compensation_monthly: 5_300_000,
}

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)

type SortKey = 'entry_date' | 'category' | 'payer_name' | 'amount_excl_tax' | 'status'

function SortableTh({
  label, sortKey, current, dir, onClick, align,
}: {
  label: string; sortKey: SortKey; current: SortKey; dir: 'asc' | 'desc'
  onClick: (key: SortKey) => void; align?: 'right'
}) {
  const active = current === sortKey
  return (
    <th className={`px-3 py-2.5 ${align === 'right' ? 'text-right' : ''}`}>
      <button
        type="button"
        onClick={() => onClick(sortKey)}
        className={`inline-flex items-center gap-1 font-medium hover:text-slate-600 ${active ? 'text-slate-600' : ''}`}
      >
        {label}
        <span className="text-[10px]">{active ? (dir === 'asc' ? '▲' : '▼') : ''}</span>
      </button>
    </th>
  )
}


function topRoundedBarPath(x: number, y: number, w: number, h: number, r: number): string {
  if (h <= 0) return ''
  const rr = Math.min(r, w / 2, h)
  return `M${x},${y + h} L${x},${y + rr} Q${x},${y} ${x + rr},${y} L${x + w - rr},${y} Q${x + w},${y} ${x + w},${y + rr} L${x + w},${y + h} Z`
}

function MonthlyBarChart({ data, color, monthlyTarget }: {
  data: { label: string; value: number }[]
  color: string
  monthlyTarget?: number
}) {
  const [hover, setHover] = useState<number | null>(null)
  const rawMax = Math.max(1, ...data.map(d => d.value), monthlyTarget ?? 0)
  const axisMax = rawMax * 1.15
  const W = 760, H = 168, padL = 46, padR = 6, padT = 10, padB = 22
  const chartH = H - padT - padB
  const plotW = W - padL - padR
  const slot = plotW / data.length
  const barW = Math.min(30, slot * 0.55)
  const yFor = (v: number) => padT + chartH * (1 - v / axisMax)
  const ticks = [0, 1 / 3, 2 / 3, 1].map(f => axisMax * f)

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height: 168 }} preserveAspectRatio="none">
        {ticks.map(t => (
          <g key={t}>
            <line x1={padL} x2={W - padR} y1={yFor(t)} y2={yFor(t)} stroke="#eef2f7" strokeWidth={1} />
            <text x={padL - 6} y={yFor(t)} dy={3} textAnchor="end" fontSize={9} fill="#94a3b8">{formatAmount(t)}</text>
          </g>
        ))}
        <line x1={padL} y1={padT + chartH} x2={W - padR} y2={padT + chartH} stroke="#e2e8f0" strokeWidth={1} />
        {data.map((d, i) => {
          const h = d.value > 0 ? Math.max(3, (d.value / axisMax) * chartH) : 0
          const x = padL + i * slot + (slot - barW) / 2
          const y = padT + chartH - h
          return (
            <g
              key={i}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(cur => (cur === i ? null : cur))}
              className="cursor-default"
            >
              <rect x={padL + i * slot} y={padT} width={slot} height={chartH} fill="transparent" />
              {h > 0 && <path d={topRoundedBarPath(x, y, barW, h, 4)} fill={color} opacity={hover === i ? 1 : 0.82} />}
              <text x={padL + i * slot + slot / 2} y={H - 7} textAnchor="middle" fontSize={9} fill="#94a3b8">{d.label}</text>
            </g>
          )
        })}
        {monthlyTarget != null && monthlyTarget > 0 && (
          <g>
            <line
              x1={padL} x2={W - padR} y1={yFor(monthlyTarget)} y2={yFor(monthlyTarget)}
              stroke="#94a3b8" strokeWidth={1.25} strokeDasharray="4 3"
            />
            <text x={W - padR} y={yFor(monthlyTarget) - 4} textAnchor="end" fontSize={9} fill="#94a3b8">
              目標（月割 {formatAmount(monthlyTarget)}）
            </text>
          </g>
        )}
      </svg>
      {hover !== null && data[hover] && (
        <div
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-full rounded-md bg-slate-900 px-2 py-1 text-xs font-medium whitespace-nowrap text-white shadow-lg"
          style={{ left: `${((padL + (hover + 0.5) * slot) / W) * 100}%`, top: `${(padT / H) * 100}%` }}
        >
          {data[hover]!.label}：{formatAmount(data[hover]!.value)}
        </div>
      )}
    </div>
  )
}

const COUNT_PROJECT_STATUS: Record<string, string> = {
  planning: '見込み', in_progress: '申請準備中', submitted: '申請済み', accepted: '採択',
  rejected: '不採択', lost: '失注', completed: '完了',
}

// 案件名・補助金名から公募回を拾う（専用の項目がないため）。「20回」「第１回」「8次」「（１回）」などに対応。
function extractRound(...texts: (string | null | undefined)[]): string | null {
  for (const t of texts) {
    if (!t) continue
    const half = t.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    const m = half.match(/第?\s*(\d+)\s*[回次]/)
    if (m) return `第${m[1]}回`
  }
  return null
}

// 実数クリック時の一覧。補助金名（公募回）ごとに案件をまとめ、申請金額の小計を出す。行の「編集」から案件の項目をその場で直せる。
function CountBreakdownList({ items, projects, customers, manual, onSaveEntry, onOpen, onOpenCustomer, onSave }: {
  items: { name: string; projectIds: Set<string>; customerId: string | null; entryIds: Set<string> }[]
  projects: DbProject[]
  customers: DbCustomer[]
  manual: DbRevenueEntry[]
  onSaveEntry: (id: string, patch: { entry_date: string; amount_excl_tax: number; status: 'confirmed' | 'forecast'; memo: string | null }) => Promise<void>
  onOpen: (projectId: string) => void
  onOpenCustomer: (customerId: string) => void
  onSave: (id: string, patch: { title: string; applied_amount: number | null; deadline: string | null; status: DbProject['status'] }) => Promise<void>
}) {
  const norm = (n: string) => n.replace(/[\s　]|カ[）】)]|株式会社|\(株\)|（株）/g, '')
  const [editId, setEditId] = useState<string | null>(null)
  const [form, setForm] = useState({ title: '', amount: '', deadline: '', status: 'submitted' as DbProject['status'] })
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')
  // 手入力売上の編集：顧客行を開いて、その顧客の売上明細を1件ずつ直す
  const [openEntries, setOpenEntries] = useState<string | null>(null)
  const [entryId, setEntryId] = useState<string | null>(null)
  const [eform, setEform] = useState({ date: '', amount: '', status: 'confirmed' as 'confirmed' | 'forecast', memo: '' })
  const saveEntry = async () => {
    if (!entryId) return
    const amount = Number(eform.amount.replace(/[,，]/g, ''))
    if (!eform.date || !Number.isFinite(amount)) { setErr('日付と金額（数字）を入力してください'); return }
    setSaving(true); setErr('')
    try {
      await onSaveEntry(entryId, { entry_date: eform.date, amount_excl_tax: amount, status: eform.status, memo: eform.memo.trim() || null })
      setEntryId(null)
    } catch { setErr('保存に失敗しました') } finally { setSaving(false) }
  }
  type Item = { id: string | null; customerId: string | null; customer: string; status: string; applied: number; date: string; project?: DbProject; entryIds?: string[] }
  const groups = new Map<string, Item[]>()
  for (const it of items) {
    const ps = [...it.projectIds].map(id => projects.find(p => p.id === id)).filter((p): p is DbProject => !!p)
    if (ps.length === 0) {
      const g = groups.get('案件未紐付け（手入力の売上）') ?? []
      g.push({ id: null, customerId: it.customerId ?? customers.find(c => norm(c.company_name) === norm(it.name))?.id ?? null, customer: it.name, status: '', applied: 0, date: '9999', entryIds: [...it.entryIds] })
      groups.set('案件未紐付け（手入力の売上）', g)
      continue
    }
    for (const p of ps) {
      const round = extractRound(p.title, p.subsidy_name)
      const key = `${p.subsidy_name || '補助金名未設定'}　${round ?? '（回の記載なし）'}`
      const g = groups.get(key) ?? []
      g.push({ id: p.id, customerId: null, customer: p.customers?.company_name ?? it.name, status: COUNT_PROJECT_STATUS[p.status] ?? p.status, applied: p.applied_amount ?? 0, date: p.deadline ?? p.result_at?.slice(0, 10) ?? '9999', project: p })
      groups.set(key, g)
    }
  }
  // 日付順（申請締切日の早い順）。グループは中の最も早い日付で並べる。
  for (const g of groups.values()) g.sort((a, b) => a.date.localeCompare(b.date))
  const sorted = [...groups.entries()].sort((a, b) => a[1][0]!.date.localeCompare(b[1][0]!.date) || a[0].localeCompare(b[0], 'ja', { numeric: true }))
  const total = sorted.reduce((s, [, g]) => s + g.reduce((a, r) => a + r.applied, 0), 0)

  const startEdit = (p: DbProject) => {
    setEditId(p.id); setErr('')
    setForm({ title: p.title, amount: p.applied_amount != null ? String(p.applied_amount) : '', deadline: p.deadline ?? '', status: p.status })
  }
  const save = async () => {
    if (!editId) return
    const amount = form.amount.trim() === '' ? null : Number(form.amount.replace(/[,，]/g, ''))
    if (amount !== null && !Number.isFinite(amount)) { setErr('申請金額は数字で入力してください'); return }
    setSaving(true); setErr('')
    try {
      await onSave(editId, { title: form.title.trim() || '無題', applied_amount: amount, deadline: form.deadline || null, status: form.status })
      setEditId(null)
    } catch { setErr('保存に失敗しました') } finally { setSaving(false) }
  }

  return (
    <div className="max-h-[60vh] overflow-y-auto text-sm">
      {sorted.map(([name, g]) => (
        <div key={name} className="mb-3">
          <div className="flex items-center justify-between bg-slate-50 px-2 py-1.5 text-xs font-semibold text-slate-600">
            <span>{name}（{g.length}件）</span>
            <span>申請金額計 {formatAmount(g.reduce((a, r) => a + r.applied, 0))}</span>
          </div>
          <div className="flex items-center gap-2 px-2 py-1 text-[10px] text-slate-400">
            <span className="w-24">申請日（締切日）</span><span className="flex-1">顧客</span><span>状況</span><span className="w-24 text-right">申請金額</span><span className="w-8" />
          </div>
          <ul className="divide-y divide-slate-50">
            {g.map((r, i) => (
              <li key={`${r.id ?? 'm'}-${i}`} className="text-slate-700">
                {editId && r.id === editId ? (
                  <div className="space-y-2 bg-amber-50/50 px-2 py-2">
                    <div className="text-xs text-slate-500">{r.customer}</div>
                    <input className="input" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="案件名（公募回もここ：例 持続化補助金20回）" />
                    <div className="grid grid-cols-3 gap-2">
                      <input type="date" className="input" value={form.deadline} onChange={e => setForm({ ...form, deadline: e.target.value })} />
                      <input className="input" inputMode="numeric" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} placeholder="申請金額（円）" />
                      <select className="input" value={form.status} onChange={e => setForm({ ...form, status: e.target.value as DbProject['status'] })}>
                        {Object.entries(COUNT_PROJECT_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                    </div>
                    {err && <p className="text-xs text-rose-600">{err}</p>}
                    <div className="flex justify-end gap-2">
                      <button type="button" className="rounded-lg px-3 py-1 text-xs text-slate-500 hover:bg-slate-100" onClick={() => setEditId(null)}>キャンセル</button>
                      <button type="button" disabled={saving} className="rounded-lg bg-brand-600 px-3 py-1 text-xs font-medium text-white disabled:opacity-50" onClick={save}>{saving ? '保存中…' : '保存'}</button>
                    </div>
                  </div>
                ) : (
                  <div
                    className={`flex items-center gap-2 px-2 py-2 ${r.id || r.customerId ? 'cursor-pointer hover:bg-slate-50' : ''}`}
                    onClick={r.id ? () => onOpen(r.id!) : r.customerId ? () => onOpenCustomer(r.customerId!) : undefined}>
                    <span className="w-24 text-xs text-slate-400">{r.date === '9999' ? '' : formatDate(r.date)}</span>
                    <span className="flex-1">{r.customer}{(r.id || r.customerId) && <span className="ml-1 text-slate-300">›</span>}</span>
                    {r.status && <span className="badge bg-slate-100 text-slate-500 text-[10px]">{r.status}</span>}
                    <span className="w-24 text-right text-slate-500">{r.id ? (r.applied ? formatAmount(r.applied) : '未入力') : ''}</span>
                    <span className="w-8 text-right">
                      {r.project && (
                        <button type="button" className="text-xs text-brand-600 hover:underline"
                          onClick={e => { e.stopPropagation(); startEdit(r.project!) }}>編集</button>
                      )}
                      {!r.project && r.entryIds && r.entryIds.length > 0 && (
                        <button type="button" className="text-xs text-brand-600 hover:underline"
                          onClick={e => { e.stopPropagation(); setEntryId(null); setErr(''); setOpenEntries(openEntries === `${name}-${i}` ? null : `${name}-${i}`) }}>編集</button>
                      )}
                    </span>
                  </div>
                )}
                {openEntries === `${name}-${i}` && r.entryIds && (
                  <div className="space-y-1 bg-amber-50/50 px-2 py-2">
                    <p className="text-[10px] text-slate-400">{r.customer} の売上明細（手入力）</p>
                    {r.entryIds.map(eid => manual.find(m => m.id === eid)).filter((m): m is DbRevenueEntry => !!m).map(m => (
                      entryId === m.id ? (
                        <div key={m.id} className="space-y-2 rounded-lg border border-amber-200 bg-white p-2">
                          <div className="grid grid-cols-3 gap-2">
                            <input type="date" className="input" value={eform.date} onChange={e => setEform({ ...eform, date: e.target.value })} />
                            <input className="input" inputMode="numeric" value={eform.amount} onChange={e => setEform({ ...eform, amount: e.target.value })} placeholder="金額（税抜）" />
                            <select className="input" value={eform.status} onChange={e => setEform({ ...eform, status: e.target.value as 'confirmed' | 'forecast' })}>
                              <option value="confirmed">確定</option><option value="forecast">見込み</option>
                            </select>
                          </div>
                          <input className="input" value={eform.memo} onChange={e => setEform({ ...eform, memo: e.target.value })} placeholder="メモ" />
                          {err && <p className="text-xs text-rose-600">{err}</p>}
                          <div className="flex justify-end gap-2">
                            <button type="button" className="rounded-lg px-3 py-1 text-xs text-slate-500 hover:bg-slate-100" onClick={() => setEntryId(null)}>キャンセル</button>
                            <button type="button" disabled={saving} className="rounded-lg bg-brand-600 px-3 py-1 text-xs font-medium text-white disabled:opacity-50" onClick={saveEntry}>{saving ? '保存中…' : '保存'}</button>
                          </div>
                        </div>
                      ) : (
                        <div key={m.id} className="flex items-center gap-2 text-xs text-slate-600">
                          <span className="w-24 text-slate-400">{formatDate(m.entry_date)}</span>
                          <span className="w-24 text-right">{formatAmount(m.amount_excl_tax)}</span>
                          <span className="badge bg-slate-100 text-slate-500 text-[10px]">{m.status === 'confirmed' ? '確定' : '見込み'}</span>
                          <span className="flex-1 truncate text-slate-400">{m.memo ?? ''}</span>
                          <button type="button" className="text-brand-600 hover:underline"
                            onClick={() => { setErr(''); setEntryId(m.id); setEform({ date: m.entry_date, amount: String(m.amount_excl_tax), status: m.status, memo: m.memo ?? '' }) }}>修正</button>
                        </div>
                      )
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {sorted.length > 0 && <p className="px-2 text-right text-xs text-slate-500">申請金額 総計 {formatAmount(total)}</p>}
    </div>
  )
}

export default function RevenuePage() {
  const router = useRouter()
  const { role, isLoading: authLoading } = useAuth()
  const [manual,   setManual]   = useState<DbRevenueEntry[]>([])
  const [projects, setProjects] = useState<DbProject[]>([])
  const [contracts, setContracts] = useState<DbRecurringContract[]>([])
  const [customers, setCustomers] = useState<DbCustomer[]>([])
  const [loading,  setLoading]  = useState(true)
  const [tab,       setTab]     = useState<'ledger' | 'monthly' | 'contracts' | 'goals' | 'referral' | 'pl'>('ledger')
  // ?tab=referral で代理店ご紹介料タブを直接開く（useSearchParams は Suspense 必須になるため使わない）
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'referral') setTab('referral')
  }, [])
  const [modalOpen, setModalOpen] = useState(false)
  const [editing,   setEditing]   = useState<DbRevenueEntry | null>(null)
  const [saving,    setSaving]    = useState(false)
  const [error,     setError]     = useState('')
  const [syncMsg,   setSyncMsg]   = useState('')
  const [year,      setYear]      = useState(new Date().getFullYear())
  const [sortKey, setSortKey] = useState<'entry_date' | 'category' | 'payer_name' | 'amount_excl_tax' | 'status'>('entry_date')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  // 売上台帳の月絞り込み（'all' または 'YYYY-MM'）
  const [ledgerMonth, setLedgerMonth] = useState<string>('all')
  // 売上台帳の顧客名検索
  const [ledgerSearch, setLedgerSearch] = useState('')
  const [contractModalOpen, setContractModalOpen] = useState(false)
  const [editingContract, setEditingContract] = useState<DbRecurringContract | null>(null)

  // 経費内訳フォーム用: カテゴリが「外注費」の時だけ外注先の選択欄を出す。
  // 外注先はプリセット（EXPENSE_VENDORS）＋「その他（自由入力）」。
  const [expenseCategoryDraft, setExpenseCategoryDraft] = useState('')
  const [expenseVendorChoice, setExpenseVendorChoice] = useState('')

  // 目標設定（会社全体KGI・カテゴリ別前提）— 年ごとにDBの上書きを読み込みデフォルトとマージする
  const [settingsOverride, setSettingsOverride] = useState<DbRevenueSettings | null>(null)
  const [categoryOverrides, setCategoryOverrides] = useState<DbRevenueCategoryTarget[]>([])
  const [goalsLoaded, setGoalsLoaded] = useState(false)
  const [goalsSaving, setGoalsSaving] = useState(false)
  const [goalsSavedMsg, setGoalsSavedMsg] = useState('')
  const [settingsDraft, setSettingsDraft] = useState(DEFAULT_SETTINGS)
  const [categoryDraft, setCategoryDraft] = useState<Record<string, { targetCount: number; unitPrice: number; costRate: number; memo: string }>>({})

  useEffect(() => {
    setGoalsLoaded(false)
    Promise.all([fetchRevenueSettings(year), fetchRevenueCategoryTargets(year)])
      .then(([s, c]) => { setSettingsOverride(s); setCategoryOverrides(c) })
      .catch(() => {})
      .finally(() => setGoalsLoaded(true))
  }, [year])

  const categories: RevenueCategory[] = useMemo(() => {
    return categoriesForYear(year).map(def => {
      const ov = categoryOverrides.find(c => c.category === def.name)
      if (!ov) return def
      return {
        ...def,
        annualTargetCount: ov.target_count,
        unitPrice: ov.unit_price,
        costRate: ov.cost_rate,
        acceptanceRate: ov.acceptance_rate ?? def.acceptanceRate,
        isMonthly: ov.is_monthly,
        memo: ov.memo ?? def.memo,
      }
    })
  }, [categoryOverrides, year])

  const mergedSettings = useMemo(() => ({
    annual_target_amount: settingsOverride?.annual_target_amount ?? DEFAULT_SETTINGS.annual_target_amount,
    target_gross_margin_rate: settingsOverride?.target_gross_margin_rate ?? DEFAULT_SETTINGS.target_gross_margin_rate,
    executive_compensation_monthly: settingsOverride?.executive_compensation_monthly ?? DEFAULT_SETTINGS.executive_compensation_monthly,
  }), [settingsOverride])

  // 目標設定タブを開いた時、編集フォームの初期値を最新のマージ済み値に合わせる
  useEffect(() => {
    if (!goalsLoaded) return
    setSettingsDraft(mergedSettings)
    setCategoryDraft(Object.fromEntries(categories.map(c => [c.name, {
      targetCount: c.annualTargetCount, unitPrice: c.unitPrice, costRate: c.costRate, memo: c.memo ?? '',
    }])))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goalsLoaded, year])

  const handleSaveSettings = async () => {
    setGoalsSaving(true)
    setGoalsSavedMsg('')
    try {
      await upsertRevenueSettings(year, settingsDraft)
      const fresh = await fetchRevenueSettings(year)
      setSettingsOverride(fresh)
      setGoalsSavedMsg('会社全体の目標を保存しました')
    } catch {
      setError('会社全体目標の保存に失敗しました')
    } finally {
      setGoalsSaving(false)
    }
  }

  const handleSaveCategoryTargets = async () => {
    setGoalsSaving(true)
    setGoalsSavedMsg('')
    try {
      for (const cat of categories) {
        const d = categoryDraft[cat.name]
        if (!d) continue
        await upsertRevenueCategoryTarget(year, cat.name, {
          target_count: d.targetCount,
          unit_price: d.unitPrice,
          cost_rate: d.costRate,
          acceptance_rate: cat.acceptanceRate ?? null,
          is_monthly: cat.isMonthly ?? false,
          memo: d.memo.trim() || null,
        })
      }
      const fresh = await fetchRevenueCategoryTargets(year)
      setCategoryOverrides(fresh)
      setGoalsSavedMsg('カテゴリ別目標を保存しました')
    } catch {
      setError('カテゴリ別目標の保存に失敗しました')
    } finally {
      setGoalsSaving(false)
    }
  }

  const toggleSort = (key: typeof sortKey) => {
    if (key === sortKey) setSortDir(d => (d === 'asc' ? 'desc' : 'asc'))
    else { setSortKey(key); setSortDir('asc') }
  }

  const load = () => {
    Promise.all([fetchRevenueLedger(), fetchProjects(), fetchRecurringContracts(), fetchCustomers()])
      .then(([m, p, c, cu]) => { setManual(m); setProjects(p); setContracts(c); setCustomers(cu) })
      .catch(() => setError('データの取得に失敗しました'))
      .finally(() => setLoading(false))
  }

  // ページを開くたびに月額契約の未反映分を売上台帳に自動追加してから読み込む
  useEffect(() => {
    syncRecurringContracts()
      .then(n => { if (n > 0) setSyncMsg(`月額契約から${n}件を売上台帳に自動反映しました`) })
      .catch(() => {})
      .finally(load)
  }, [])

  const rows: Row[] = useMemo(() => {
    const manualRows: Row[] = manual.map(r => ({ ...r, category: categoryForDate(r.category, r.entry_date), source: 'manual' as const, customerId: r.customer_id }))
    const merged = [...manualRows, ...deriveProjectRows(projects)]
    const dir = sortDir === 'asc' ? 1 : -1
    return merged.sort((a, b) => {
      const av = a[sortKey]
      const bv = b[sortKey]
      if (av === bv) return 0
      return av < bv ? -1 * dir : 1 * dir
    })
  }, [manual, projects, sortKey, sortDir])

  const canAccess = role === 'admin'

  // 売上台帳: 月ごとの件数・金額（新しい月が先頭）と、絞り込み後の行
  const ledgerMonths = useMemo(() => {
    const m = new Map<string, { count: number; confirmed: number; forecast: number }>()
    for (const r of rows) {
      const key = r.entry_date ? r.entry_date.slice(0, 7) : '日付なし'
      const b = m.get(key) ?? { count: 0, confirmed: 0, forecast: 0 }
      b.count += 1
      if (r.status === 'confirmed') b.confirmed += r.amount_excl_tax
      else b.forecast += r.amount_excl_tax
      m.set(key, b)
    }
    return [...m.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1))
  }, [rows])
  const ledgerRows = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase().replace(/\s+/g, '')
    return rows.filter(r => {
      if (ledgerMonth !== 'all' && (r.entry_date ? r.entry_date.slice(0, 7) : '日付なし') !== ledgerMonth) return false
      if (!q) return true
      return (r.payer_name ?? '').toLowerCase().replace(/\s+/g, '').includes(q)
    })
  }, [rows, ledgerMonth, ledgerSearch])
  const ledgerSearchTotal = useMemo(() => ledgerRows.reduce((s, r) => s + r.amount_excl_tax, 0), [ledgerRows])

  // 売上の入力欄: 日付の年によって選べるカテゴリが変わる
  const [entryDateDraft, setEntryDateDraft] = useState('')
  const [entryCategory, setEntryCategory] = useState('')
  const entryCategoryNames = categoriesForYear(Number(entryDateDraft.slice(0, 4)) || new Date().getFullYear()).map(c => c.name)
  const changeEntryDate = (date: string) => {
    setEntryDateDraft(date)
    if (date.length < 10 || Number(date.slice(0, 4)) < 2000) return
    const next = categoryForDate(entryCategory, date)
    const names = categoriesForYear(Number(date.slice(0, 4))).map(c => c.name)
    setEntryCategory(names.includes(next) ? next : '')
  }

  const openCreate = () => {
    setEditing(null)
    setEntryDateDraft('')
    setEntryCategory(REVENUE_CATEGORY_NAMES[0] ?? '')
    setExpenseCategoryDraft('')
    setExpenseVendorChoice('')
    setModalOpen(true)
  }
  const openEdit = (r: DbRevenueEntry) => {
    setEditing(r)
    setEntryDateDraft(r.entry_date ?? '')
    setEntryCategory(categoryForDate(r.category, r.entry_date))
    setExpenseCategoryDraft(r.expense_category ?? '')
    setExpenseVendorChoice(
      r.expense_vendor == null ? ''
        : (EXPENSE_VENDORS as readonly string[]).includes(r.expense_vendor) ? r.expense_vendor
        : '__other__'
    )
    setModalOpen(true)
  }

  const handleToggleStatus = async (entry: DbRevenueEntry) => {
    const next: 'confirmed' | 'forecast' = entry.status === 'confirmed' ? 'forecast' : 'confirmed'
    setManual(prev => prev.map(m => m.id === entry.id ? { ...m, status: next } : m))
    try {
      await updateRevenueEntry(entry.id, {
        entry_date: entry.entry_date,
        payer_name: entry.payer_name,
        category: entry.category,
        amount_excl_tax: entry.amount_excl_tax,
        status: next,
        payment_due_date: entry.payment_due_date,
        payment_received_date: entry.payment_received_date,
        memo: entry.memo,
        customer_id: entry.customer_id,
      })
    } catch {
      setError('区分の更新に失敗しました')
      load()
    }
  }

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setSaving(true)
    setError('')
    const f = new FormData(e.currentTarget)
    const feeType = f.get('fee_type') as string
    const expenseCategory = f.get('expense_category') as string
    const expenseVendorRaw = f.get('expense_vendor') as string
    const expenseVendorOther = (f.get('expense_vendor_other') as string)?.trim()
    const expenseVendor = expenseVendorRaw === '__other__' ? (expenseVendorOther || null) : (expenseVendorRaw || null)
    const input: RevenueEntryInput = {
      entry_date:             f.get('entry_date') as string,
      payer_name:             f.get('payer_name') as string,
      category:                f.get('category') as string,
      amount_excl_tax:         Number(f.get('amount_excl_tax')),
      status:                  f.get('status') as 'confirmed' | 'forecast',
      payment_due_date:        (f.get('payment_due_date') as string) || null,
      payment_received_date:   (f.get('payment_received_date') as string) || null,
      memo:                     (f.get('memo') as string)?.trim() || null,
      customer_id:              (f.get('customer_id') as string) || null,
      expense_category:        expenseCategory || null,
      expense_amount:          expenseCategory ? Number(f.get('expense_amount') || 0) : null,
      expense_vendor:          expenseCategory === '外注費' ? expenseVendor : null,
      // 未選択なら送らない（revenue_ledger.fee_type 列が未マイグレーションの環境でも壊れないように）
      ...(feeType ? { fee_type: feeType as 'base_fee' | 'success_fee' } : {}),
    }
    try {
      if (editing) await updateRevenueEntry(editing.id, input)
      else await insertRevenueEntry(input)
      setModalOpen(false)
      load()
    } catch {
      setError('保存に失敗しました')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id: string) => {
    if (!confirm('この売上明細を削除しますか？')) return
    try {
      await deleteRevenueEntry(id)
      load()
    } catch {
      setError('削除に失敗しました')
    }
  }

  const openCreateContract = () => { setEditingContract(null); setContractModalOpen(true) }
  const openEditContract = (c: DbRecurringContract) => { setEditingContract(c); setContractModalOpen(true) }

  const handleSubmitContract = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setSaving(true)
    setError('')
    const f = new FormData(e.currentTarget)
    const input: RecurringContractInput = {
      payer_name:               f.get('payer_name') as string,
      category:                 f.get('category') as string,
      monthly_amount_excl_tax:  Number(f.get('monthly_amount_excl_tax')),
      start_month:              `${f.get('start_month')}-01`,
      end_month:                f.get('end_month') ? `${f.get('end_month')}-01` : null,
      memo:                     (f.get('memo') as string)?.trim() || null,
    }
    try {
      if (editingContract) await updateRecurringContract(editingContract.id, input)
      else await insertRecurringContract(input)
      setContractModalOpen(false)
      const n = await syncRecurringContracts()
      if (n > 0) setSyncMsg(`月額契約から${n}件を売上台帳に自動反映しました`)
      load()
    } catch {
      setError('保存に失敗しました')
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteContract = async (id: string) => {
    if (!confirm('この月額契約を削除しますか？（すでに売上台帳に反映済みの明細は残ります）')) return
    try {
      await deleteRecurringContract(id)
      load()
    } catch {
      setError('削除に失敗しました')
    }
  }

  // カテゴリ×月の集計（確定のみ／確定+見込み）
  const monthlyTotals = useMemo(() => {
    const table = new Map<string, { confirmed: number[]; withForecast: number[] }>()
    for (const cat of categories) {
      table.set(cat.name, { confirmed: Array(12).fill(0), withForecast: Array(12).fill(0) })
    }
    for (const r of [...rows, ...derivePipelineForecastRows(projects, manual), ...deriveFutureContractForecastRows(contracts, year)]) {
      const d = r.entry_date ? new Date(r.entry_date) : null
      if (!d || d.getFullYear() !== year) continue
      const mi = d.getMonth()
      const bucket = table.get(r.category) ?? table.get('その他')!
      if (r.status === 'confirmed') bucket.confirmed[mi] = (bucket.confirmed[mi] ?? 0) + r.amount_excl_tax
      bucket.withForecast[mi] = (bucket.withForecast[mi] ?? 0) + r.amount_excl_tax
    }
    return table
  }, [rows, projects, contracts, year, categories])

  // カテゴリ別の「件数/社数」の実数。1件の案件で基本料金と成功報酬が別明細になっても1件と数えるため、
  // 売上明細の件数ではなく「その年にそのカテゴリで売上がある顧客数」で数える。
  // 「カ）」「株式会社」などの表記ゆれは取り除いて同一顧客にまとめる。
  const categoryCounts = useMemo(() => {
    const normalize = (name: string) => name.replace(/[\s　]|カ[）】)]|株式会社|\(株\)|（株）/g, '')
    type CountItem = { name: string; projectIds: Set<string>; customerId: string | null; entryIds: Set<string> }
    const table = new Map<string, { confirmed: Map<string, CountItem>; withForecast: Map<string, CountItem> }>()
    for (const cat of categories) table.set(cat.name, { confirmed: new Map(), withForecast: new Map() })
    // 実績報告サポートのみの顧客は件数に含めない（売上金額には含まれる）。
    // 案件由来の行は案件の補助金名、手入力の行はメモに「実績報告」とあるもので判定する。
    const reportSupportProjectIds = new Set(
      projects.filter(p => (p.subsidy_name ?? '').includes('実績報告')).map(p => p.id)
    )
    for (const r of [...rows, ...derivePipelineForecastRows(projects, manual), ...deriveFutureContractForecastRows(contracts, year)]) {
      const d = r.entry_date ? new Date(r.entry_date) : null
      if (!d || d.getFullYear() !== year) continue
      if ((r.projectId && reportSupportProjectIds.has(r.projectId)) || (r.memo ?? '').includes('実績報告') || r.id.startsWith('project-support-')) continue
      const bucket = table.get(r.category) ?? table.get('その他')!
      const key = normalize(r.payer_name ?? '') || r.id
      const add = (m: Map<string, CountItem>) => {
        const it = m.get(key) ?? { name: r.payer_name ?? '', projectIds: new Set<string>(), customerId: null, entryIds: new Set<string>() }
        if (r.customerId) it.customerId = r.customerId
        if (r.source === 'manual') it.entryIds.add(r.id)
        if (r.projectId) it.projectIds.add(r.projectId)
        m.set(key, it)
      }
      if (r.status === 'confirmed') add(bucket.confirmed)
      add(bucket.withForecast)
    }
    return table
  }, [rows, projects, manual, contracts, year, categories])
  const [countBreakdown, setCountBreakdown] = useState<{ category: string; status: 'confirmed' | 'all' } | null>(null)

  const yearTotalConfirmed = categories.reduce(
    (s, c) => s + (monthlyTotals.get(c.name)?.confirmed.reduce((a, b) => a + b, 0) ?? 0), 0
  )
  const yearTotalWithForecast = categories.reduce(
    (s, c) => s + (monthlyTotals.get(c.name)?.withForecast.reduce((a, b) => a + b, 0) ?? 0), 0
  )
  const yearTargetTotal = categories.reduce((s, c) => s + annualTargetAmount(c), 0)

  const [breakdownFilter, setBreakdownFilter] = useState<'confirmed' | 'all' | null>(null)
  // 「売上予測」内訳モーダル内での区分タブ（確定実績のみのモーダルでは使わない）
  const [breakdownStatusTab, setBreakdownStatusTab] = useState<'all' | 'confirmed' | 'forecast'>('all')
  const yearRows = useMemo(() => {
    return [...rows, ...derivePipelineForecastRows(projects, manual), ...deriveFutureContractForecastRows(contracts, year)]
      .filter(r => r.entry_date && new Date(r.entry_date).getFullYear() === year)
      .sort((a, b) => (a.entry_date < b.entry_date ? 1 : -1))
  }, [rows, projects, contracts, year])
  const breakdownRows = breakdownFilter === 'confirmed'
    ? yearRows.filter(r => r.status === 'confirmed')
    : breakdownStatusTab === 'all'
      ? yearRows
      : yearRows.filter(r => r.status === breakdownStatusTab)

  // 月次実績（確定分のみ）の各月の金額をクリックしたときの内訳（category: null は「合計」行＝全カテゴリ）
  const [monthBreakdown, setMonthBreakdown] = useState<{ month: number; category: string | null } | null>(null)
  const monthBreakdownRows = useMemo(() => {
    if (!monthBreakdown) return []
    return yearRows.filter(r =>
      r.status === 'confirmed' &&
      r.entry_date &&
      new Date(r.entry_date).getMonth() + 1 === monthBreakdown.month &&
      (monthBreakdown.category === null || r.category === monthBreakdown.category)
    )
  }, [yearRows, monthBreakdown])

  // 事業別（補助金事業／WEB事業）の内訳。「ウェブ売上」と「補助金事業の売上」を分けて見せる。
  const lineTotalsConfirmed = useMemo(
    () => sumRowsByBusinessLine(yearRows.filter(r => r.status === 'confirmed')), [yearRows]
  )
  const lineTotalsWithForecast = useMemo(() => sumRowsByBusinessLine(yearRows), [yearRows])

  // 事業別の売上テーブルの金額をクリックしたときの内訳（対象の事業ライン＋確定のみ／確定＋見込み）
  const [lineBreakdown, setLineBreakdown] = useState<{ line: RevenueBusinessLine; status: 'confirmed' | 'all' } | null>(null)
  const lineBreakdownRows = useMemo(() => {
    if (!lineBreakdown) return []
    return yearRows.filter(r =>
      businessLineOfCategory(r.category) === lineBreakdown.line &&
      (lineBreakdown.status === 'all' || r.status === 'confirmed')
    )
  }, [yearRows, lineBreakdown])

  // 申請済み（審査結果待ち）の補助金案件の成功報酬見込み一覧。採択率での加重はせず、
  // 採択された場合にもらえる満額ベースで、資金繰り・見込み確認用に単独で集計する。
  const pendingSuccessFeeItems = useMemo(() => {
    return projects
      .filter(p => p.project_type === 'subsidy' && p.status === 'submitted')
      .map(p => ({
        projectId: p.id,
        payer_name: p.customers?.company_name ?? '—',
        amount: (p.subsidy_amount ?? p.applied_amount ?? 0) * ((p.success_fee_rate ?? 0) / 100),
        date: p.result_at ?? p.deadline,
      }))
      .filter((r): r is typeof r & { date: string } => r.amount > 0 && !!r.date && new Date(r.date).getFullYear() === year)
      .sort((a, b) => (a.date < b.date ? 1 : -1))
  }, [projects, year])
  const pendingSuccessFeeTotal = pendingSuccessFeeItems.reduce((s, r) => s + r.amount, 0)

  // 売上台帳に手入力した経費内訳（確定分）の年間合計と、売上に対する比率・粗利（実績）
  const yearExpenseTotal = useMemo(() => manual
    .filter(m => m.status === 'confirmed' && m.expense_amount && m.entry_date && new Date(m.entry_date).getFullYear() === year)
    .reduce((s, m) => s + (m.expense_amount ?? 0), 0), [manual, year])
  const yearExpenseRatio = yearTotalConfirmed ? yearExpenseTotal / yearTotalConfirmed : 0
  const yearGrossProfitActual = yearTotalConfirmed - yearExpenseTotal
  const expenseByCategory = useMemo(() => {
    const m = new Map<string, number>()
    for (const e of manual) {
      if (e.status !== 'confirmed' || !e.expense_amount || !e.entry_date) continue
      if (new Date(e.entry_date).getFullYear() !== year) continue
      const key = e.expense_category ?? 'その他'
      m.set(key, (m.get(key) ?? 0) + e.expense_amount)
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [manual, year])

  if (!authLoading && !canAccess) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-center">
        <h2 className="text-lg font-bold text-slate-900">売上管理は管理者のみ利用できます</h2>
        <p className="text-sm text-slate-500">このページを表示する権限がありません。</p>
        <a href="/" className="mt-2 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
          ダッシュボードに戻る
        </a>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6">
      <PageHeader title="売上管理" description="売上台帳・月次実績・売上予測（補助金案件・WEB制作案件から自動反映）">
        <a
          href="https://claude.ai/code/routines/trig_01G5bRGxZmeWvTDmXh1s6Rzi"
          target="_blank"
          rel="noopener noreferrer"
          className="btn-secondary text-sm"
        >
          📊 営業・経営分析レポートを更新
        </a>
        {tab === 'ledger' && (
          <button className="btn-primary text-sm" onClick={openCreate}>+ 売上を追加</button>
        )}
        {tab === 'contracts' && (
          <button className="btn-primary text-sm" onClick={openCreateContract}>+ 月額契約を追加</button>
        )}
      </PageHeader>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
      )}
      {syncMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{syncMsg}</div>
      )}

      <div className="flex gap-1 border-b border-slate-200">
        {[
          { key: 'ledger', label: '売上台帳' },
          { key: 'monthly', label: '月次実績・売上予測' },
          { key: 'contracts', label: '月額契約' },
          { key: 'goals', label: '目標設定' },
          { key: 'referral', label: '代理店ご紹介料' },
          { key: 'pl', label: '損益推移' },
        ].map(t => (
          <button
            key={t.key}
            onClick={() => setTab(t.key as typeof tab)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${
              tab === t.key ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'ledger' && (
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full sm:w-80">
            <input
              type="search"
              value={ledgerSearch}
              onChange={e => setLedgerSearch(e.target.value)}
              placeholder="顧客名で検索"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm placeholder:text-slate-400 focus:border-brand-600 focus:outline-none"
            />
          </div>
          {ledgerSearch.trim() && (
            <span className="text-xs text-slate-500">
              {ledgerRows.length}件　合計 {formatAmount(ledgerSearchTotal)}（税抜）
              <button type="button" className="ml-2 text-brand-600 hover:underline" onClick={() => setLedgerSearch('')}>クリア</button>
            </span>
          )}
        </div>
      )}

      {tab === 'ledger' && (
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {[['all', '全期間', rows.length] as const, ...ledgerMonths.map(([k, v]) => [k, k === '日付なし' ? k : `${k.slice(0, 4)}年${Number(k.slice(5))}月`, v.count] as const)].map(([key, label, count]) => (
            <button
              key={key}
              onClick={() => setLedgerMonth(key)}
              className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                ledgerMonth === key
                  ? 'border-brand-600 bg-brand-600 text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {label}<span className="ml-1 opacity-70">{count}</span>
            </button>
          ))}
        </div>
      )}

      {tab === 'ledger' && (
        <div className="card overflow-x-auto p-0">
          <table className="w-full min-w-[1050px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs text-slate-400">
                <SortableTh label="日付" sortKey="entry_date" current={sortKey} dir={sortDir} onClick={toggleSort} />
                <SortableTh label="顧客" sortKey="payer_name" current={sortKey} dir={sortDir} onClick={toggleSort} />
                <SortableTh label="カテゴリ" sortKey="category" current={sortKey} dir={sortDir} onClick={toggleSort} />
                <SortableTh label="金額（税抜）" sortKey="amount_excl_tax" current={sortKey} dir={sortDir} onClick={toggleSort} align="right" />
                <th className="px-3 py-2.5">内訳（基本／成功報酬）</th>
                <th className="px-3 py-2.5">経費</th>
                <SortableTh label="区分" sortKey="status" current={sortKey} dir={sortDir} onClick={toggleSort} />
                <th className="px-3 py-2.5">入金予定日</th>
                <th className="px-3 py-2.5">入金日</th>
                <th className="px-3 py-2.5">メモ</th>
                <th className="px-3 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {ledgerRows.map((r, idx) => {
                const monthKey = r.entry_date ? r.entry_date.slice(0, 7) : '日付なし'
                const prev = idx > 0 ? ledgerRows[idx - 1] : undefined
                const prevKey = prev ? (prev.entry_date ? prev.entry_date.slice(0, 7) : '日付なし') : null
                const showMonthHeader = sortKey === 'entry_date' && monthKey !== prevKey
                const mt = ledgerMonths.find(([k]) => k === monthKey)?.[1]
                return (
                <Fragment key={r.id}>
                {showMonthHeader && (
                  <tr className="border-y border-brand-100 bg-brand-50">
                    <td colSpan={11} className="px-3 py-2 text-sm font-bold text-brand-800">
                      {monthKey === '日付なし' ? monthKey : `${monthKey.slice(0, 4)}年${Number(monthKey.slice(5))}月`}
                      {mt && (
                        <span className="ml-3 text-xs font-normal text-slate-600">
                          {mt.count}件　確定 {formatAmount(mt.confirmed)}　見込み {formatAmount(mt.forecast)}
                        </span>
                      )}
                    </td>
                  </tr>
                )}
                <tr
                  className={`border-b border-slate-50 hover:bg-slate-50/60 ${r.source === 'project' && r.projectId ? 'cursor-pointer' : ''}`}
                  onClick={r.source === 'project' && r.projectId ? () => router.push(`/projects/${r.projectId}`) : undefined}
                  title={r.source === 'project' && r.projectId ? '案件の詳細・編集を開く' : undefined}
                >
                  <td className="px-3 py-2.5 whitespace-nowrap">{r.entry_date || '—'}</td>
                  <td className="px-3 py-2.5">
                    {r.customerId ? (
                      <Link
                        href={`/customers/${r.customerId}`}
                        onClick={e => e.stopPropagation()}
                        className="text-brand-600 hover:underline"
                      >
                        {r.payer_name}
                      </Link>
                    ) : r.payer_name}
                  </td>
                  <td className="px-3 py-2.5">{r.category}</td>
                  <td className="px-3 py-2.5 text-right font-medium">{formatAmount(r.amount_excl_tax)}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap text-xs text-slate-500">
                    {r.baseFee != null && r.successFee != null
                      ? `基本 ${formatAmount(r.baseFee)} + 成功報酬 ${formatAmount(r.successFee)}`
                      : r.baseFee != null ? '基本料金'
                      : r.successFee != null ? '成功報酬'
                      : r.fee_type === 'base_fee' ? '基本料金'
                      : r.fee_type === 'success_fee' ? '成功報酬'
                      : '—'}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap text-xs text-slate-500">
                    {r.expense_category
                      ? `${r.expense_category} ${formatAmount(r.expense_amount ?? 0)}${r.expense_vendor ? `（${r.expense_vendor}）` : ''}`
                      : '—'}
                  </td>
                  <td className="px-3 py-2.5">
                    {r.source === 'manual' ? (
                      <button
                        type="button"
                        title="クリックで確定⇔見込みを切替"
                        onClick={() => handleToggleStatus(manual.find(m => m.id === r.id)!)}
                        className={`badge text-xs transition-colors hover:opacity-75 ${r.status === 'confirmed' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}
                      >
                        {r.status === 'confirmed' ? '確定' : '見込み'}
                      </button>
                    ) : (
                      <span className={`badge text-xs ${r.status === 'confirmed' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                        {r.status === 'confirmed' ? '確定' : '見込み'}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{r.payment_due_date ?? '—'}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{r.payment_received_date ?? '—'}</td>
                  <td className="px-3 py-2.5 max-w-[160px] truncate text-slate-500">{r.memo ?? '—'}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap text-right">
                    {r.source === 'manual' ? (
                      <>
                        <button className="text-xs font-medium text-brand-600 hover:underline"
                          onClick={() => openEdit(manual.find(m => m.id === r.id)!)}>編集</button>
                        <button className="ml-2 text-xs font-medium text-rose-600 hover:underline"
                          onClick={() => handleDelete(r.id)}>削除</button>
                      </>
                    ) : (
                      <a
                        href={`/projects/${r.projectId}`}
                        onClick={e => e.stopPropagation()}
                        className="text-xs font-medium text-brand-600 hover:underline"
                      >
                        詳細・編集
                      </a>
                    )}
                  </td>
                </tr>
                </Fragment>
                )
              })}
              {!loading && ledgerRows.length === 0 && (
                <tr><td colSpan={11} className="py-10 text-center text-sm text-slate-300">売上明細はまだありません</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'monthly' && (
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-2">
            <button className="btn-secondary text-sm" onClick={() => setYear(y => y - 1)}>← {year - 1}年</button>
            <span className="text-sm font-semibold text-slate-700">{year}年</span>
            <button className="btn-secondary text-sm" onClick={() => setYear(y => y + 1)}>{year + 1}年 →</button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="card p-4">
              <p className="text-xs text-slate-400">年間目標売上</p>
              <p className="mt-1 text-xl font-bold text-slate-900">{formatAmount(yearTargetTotal)}</p>
            </div>
            <button type="button" className="card p-4 text-left transition-shadow hover:shadow-md" onClick={() => { setBreakdownStatusTab('all'); setBreakdownFilter('confirmed') }}>
              <p className="text-xs text-slate-400">確定実績（{year}年）</p>
              <p className="mt-1 text-xl font-bold text-emerald-600">{formatAmount(yearTotalConfirmed)}</p>
              <p className="text-xs text-slate-400">達成率 {yearTargetTotal ? Math.round((yearTotalConfirmed / yearTargetTotal) * 100) : 0}%（クリックで内訳）</p>
            </button>
            <button type="button" className="card p-4 text-left transition-shadow hover:shadow-md" onClick={() => { setBreakdownStatusTab('all'); setBreakdownFilter('all') }}>
              <p className="text-xs text-slate-400">売上予測（確定＋見込み）</p>
              <p className="mt-1 text-xl font-bold text-amber-600">{formatAmount(yearTotalWithForecast)}</p>
              <p className="text-xs text-slate-400">達成率 {yearTargetTotal ? Math.round((yearTotalWithForecast / yearTargetTotal) * 100) : 0}%（クリックで内訳）</p>
            </button>
          </div>

          {/* カテゴリ別の目標件数と実数。売上の達成率とは別に「何件取れたか」を管理する */}
          <div className="card overflow-x-auto p-0">
            <div className="border-b border-slate-100 px-4 py-3">
              <h3 className="text-sm font-semibold text-slate-900">目標件数と実数（{year}年）</h3>
              <p className="mt-0.5 text-xs text-slate-400">
                実数は、その年にカテゴリ内で売上のある顧客数です（基本料金と成功報酬が別明細でも1件、基本料金のみ・不採択でも1件）。実績報告サポートのみの売上は件数に含めません。月額のカテゴリは社数です。数字をクリックすると顧客一覧を表示します。
              </p>
            </div>
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs text-slate-400">
                  <th className="px-3 py-2.5">カテゴリ</th>
                  <th className="px-3 py-2.5 text-right">目標</th>
                  <th className="px-3 py-2.5 text-right">実数（確定）</th>
                  <th className="px-3 py-2.5 text-right">達成率</th>
                  <th className="px-3 py-2.5 text-right">あと</th>
                  <th className="px-3 py-2.5 text-right">見込み含む</th>
                  <th className="px-3 py-2.5 text-right">目標単価</th>
                  <th className="px-3 py-2.5 text-right">実績単価</th>
                </tr>
              </thead>
              <tbody>
                {categories.map(cat => {
                  const counts = categoryCounts.get(cat.name)
                  const confirmedN = counts?.confirmed.size ?? 0
                  const forecastN = counts?.withForecast.size ?? 0
                  if (!cat.annualTargetCount && !forecastN) return null
                  const rate = cat.annualTargetCount ? Math.round((confirmedN / cat.annualTargetCount) * 100) : null
                  const remain = Math.max(0, cat.annualTargetCount - confirmedN)
                  const confirmedSales = monthlyTotals.get(cat.name)?.confirmed.reduce((a, b) => a + b, 0) ?? 0
                  const unit = cat.isMonthly ? '社' : '件'
                  // 実績単価: 通常は確定売上÷件数。月額のカテゴリは目標単価と揃えるため、1社あたりの月額（確定売上÷社数÷売上のあった月数）
                  const confirmedMonths = monthlyTotals.get(cat.name)?.confirmed.filter(v => v > 0).length ?? 0
                  const actualUnit = confirmedN
                    ? (cat.isMonthly ? (confirmedMonths ? confirmedSales / confirmedN / confirmedMonths : 0) : confirmedSales / confirmedN)
                    : 0
                  return (
                    <tr key={cat.name} className="border-b border-slate-50">
                      <td className="px-3 py-2.5 font-medium text-slate-700 whitespace-nowrap">
                        {cat.name}{cat.isMonthly && <span className="ml-1 badge bg-slate-100 text-slate-500 text-[10px]">月額</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-500">{cat.annualTargetCount ? `${cat.annualTargetCount}${unit}` : '—'}</td>
                      <td className="px-3 py-2.5 text-right">
                        <button type="button" className="font-semibold text-emerald-600 hover:underline"
                          onClick={() => setCountBreakdown({ category: cat.name, status: 'confirmed' })}>
                          {confirmedN}{unit}
                        </button>
                      </td>
                      <td className={`px-3 py-2.5 text-right font-medium ${rate === null ? 'text-slate-300' : rate >= 100 ? 'text-emerald-600' : rate >= 60 ? 'text-amber-600' : 'text-rose-500'}`}>
                        {rate === null ? '—' : `${rate}%`}
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-500">{cat.annualTargetCount ? `${remain}${unit}` : '—'}</td>
                      <td className="px-3 py-2.5 text-right">
                        <button type="button" className="text-amber-600 hover:underline"
                          onClick={() => setCountBreakdown({ category: cat.name, status: 'all' })}>
                          {forecastN}{unit}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-400">{cat.unitPrice ? formatAmount(cat.unitPrice) : '—'}</td>
                      <td className={`px-3 py-2.5 text-right ${actualUnit && cat.unitPrice && actualUnit < cat.unitPrice * 0.8 ? 'text-rose-500' : 'text-slate-600'}`}>
                        {actualUnit ? formatAmount(Math.round(actualUnit)) : '—'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* 事業別の売上（補助金事業／WEB事業）。ウェブ売上と補助金事業の売上を分けて確認できるようにする */}
          <div className="card overflow-x-auto p-0">
            <div className="border-b border-slate-100 px-4 py-3">
              <h3 className="text-sm font-semibold text-slate-900">事業別の売上（{year}年）</h3>
            </div>
            <table className="w-full min-w-[500px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs text-slate-400">
                  <th className="px-3 py-2">事業</th>
                  <th className="px-3 py-2 text-right">確定実績</th>
                  <th className="px-3 py-2 text-right">確定＋見込み</th>
                </tr>
              </thead>
              <tbody>
                {BUSINESS_LINES.filter(line => lineTotalsConfirmed[line] || lineTotalsWithForecast[line]).map(line => (
                  <tr key={line} className="border-b border-slate-50">
                    <td className="px-3 py-2 font-medium text-slate-700">{BUSINESS_LINE_LABELS[line]}</td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        className="text-emerald-600 hover:underline"
                        onClick={() => setLineBreakdown({ line, status: 'confirmed' })}
                      >
                        {formatAmount(lineTotalsConfirmed[line])}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        className="text-amber-600 hover:underline"
                        onClick={() => setLineBreakdown({ line, status: 'all' })}
                      >
                        {formatAmount(lineTotalsWithForecast[line])}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 売上台帳に手入力した経費内訳（確定分）の年間集計。売上に対する経費比率・粗利（実績）を確認できるようにする */}
          <div className="card overflow-x-auto p-0">
            <div className="border-b border-slate-100 px-4 py-3">
              <h3 className="text-sm font-semibold text-slate-900">売上・経費比率（実績・{year}年）</h3>
              <p className="mt-0.5 text-xs text-slate-400">売上台帳の各明細に入力した「経費内訳」（確定分）の集計です。</p>
            </div>
            <div className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-4">
              <div>
                <p className="text-xs text-slate-400">確定売上</p>
                <p className="mt-1 text-lg font-bold text-emerald-600">{formatAmount(yearTotalConfirmed)}</p>
              </div>
              <div>
                <p className="text-xs text-slate-400">経費合計</p>
                <p className="mt-1 text-lg font-bold text-rose-600">{formatAmount(yearExpenseTotal)}</p>
              </div>
              <div>
                <p className="text-xs text-slate-400">経費比率（対売上）</p>
                <p className="mt-1 text-lg font-bold text-slate-900">{Math.round(yearExpenseRatio * 1000) / 10}%</p>
              </div>
              <div>
                <p className="text-xs text-slate-400">粗利（実績）</p>
                <p className="mt-1 text-lg font-bold text-slate-900">{formatAmount(yearGrossProfitActual)}</p>
              </div>
            </div>
            {expenseByCategory.length > 0 && (
              <table className="w-full min-w-[400px] border-t border-slate-100 text-xs">
                <thead>
                  <tr className="text-left text-slate-400">
                    <th className="px-4 py-2">経費カテゴリ</th>
                    <th className="px-4 py-2 text-right">金額</th>
                    <th className="px-4 py-2 text-right">構成比</th>
                  </tr>
                </thead>
                <tbody>
                  {expenseByCategory.map(([cat, amt]) => (
                    <tr key={cat} className="border-t border-slate-50">
                      <td className="px-4 py-2 text-slate-700">{cat}</td>
                      <td className="px-4 py-2 text-right font-medium">{formatAmount(amt)}</td>
                      <td className="px-4 py-2 text-right text-slate-400">{yearExpenseTotal ? Math.round((amt / yearExpenseTotal) * 1000) / 10 : 0}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* 申請済み（審査結果待ち）補助金案件の成功報酬見込み。採択率での加重はせず、
              採択された場合の満額ベースで、いくら・何件・いつ判定が出る見込みかを別枠で確認できるようにする。 */}
          <div className="card overflow-x-auto p-0">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">成功報酬見込み（申請済み・審査待ち）（{year}年）</h3>
                <p className="mt-0.5 text-xs text-slate-400">審査結果待ちの案件が採択された場合にもらえる成功報酬の満額（採択率での加重なし）。</p>
              </div>
              <div className="text-right">
                <p className="text-lg font-bold text-amber-600 whitespace-nowrap">{formatAmount(pendingSuccessFeeTotal)}</p>
                <p className="text-xs text-slate-400 whitespace-nowrap">{pendingSuccessFeeItems.length}件</p>
              </div>
            </div>
            <table className="w-full min-w-[500px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs text-slate-400">
                  <th className="px-3 py-2">判定予定日</th>
                  <th className="px-3 py-2">顧客</th>
                  <th className="px-3 py-2 text-right">成功報酬見込み（満額）</th>
                </tr>
              </thead>
              <tbody>
                {pendingSuccessFeeItems.map(r => (
                  <tr key={r.projectId} className="cursor-pointer border-b border-slate-50 hover:bg-slate-50/60" onClick={() => router.push(`/projects/${r.projectId}`)}>
                    <td className="px-3 py-2 whitespace-nowrap">{formatDate(r.date)}</td>
                    <td className="px-3 py-2">{r.payer_name}</td>
                    <td className="px-3 py-2 text-right font-medium text-amber-600">{formatAmount(r.amount)}</td>
                  </tr>
                ))}
                {pendingSuccessFeeItems.length === 0 && (
                  <tr><td colSpan={3} className="py-8 text-center text-sm text-slate-300">{year}年の審査待ち案件はまだありません</td></tr>
                )}
              </tbody>
            </table>
          </div>

          {[
            { key: 'confirmed' as const,    title: '月次実績（確定分のみ）', note: null },
            {
              key: 'withForecast' as const, title: '売上予測（確定＋見込み）',
              note: '補助金の見込み〜準備中案件はカテゴリの採択率で加重、申請済み案件は採択時の満額をそのまま含めています',
            },
          ].map(block => (
            <div key={block.key} className="card overflow-x-auto p-0">
              <div className="border-b border-slate-100 px-4 py-3">
                <h3 className="text-sm font-semibold text-slate-900">{block.title}</h3>
                {block.note && <p className="mt-0.5 text-xs text-slate-400">{block.note}</p>}
              </div>
              <div className="border-b border-slate-100 px-4 py-3">
                <MonthlyBarChart
                  color={block.key === 'confirmed' ? '#059669' : '#d97706'}
                  data={MONTHS.map((m, mi) => ({
                    label: `${m}月`,
                    value: categories.reduce((s, cat) => s + (monthlyTotals.get(cat.name)?.[block.key][mi] ?? 0), 0),
                  }))}
                  monthlyTarget={categories.reduce((s, c) => s + annualTargetAmount(c), 0) / 12}
                />
              </div>
              <table className="w-full min-w-[1000px] text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-slate-400">
                    <th className="px-3 py-2">カテゴリ</th>
                    {MONTHS.map(m => <th key={m} className="px-2 py-2 text-right">{m}月</th>)}
                    <th className="px-3 py-2 text-right">年間計</th>
                    <th className="px-3 py-2 text-right">目標</th>
                    <th className="px-3 py-2 text-right">達成率</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.map((cat, i) => {
                    const bucket = monthlyTotals.get(cat.name)!
                    const arr = bucket[block.key]
                    const total = arr.reduce((a, b) => a + b, 0)
                    const target = annualTargetAmount(cat)
                    const rate = target ? Math.round((total / target) * 100) : null
                    // 事業ライン（補助金事業／WEB事業／その他）が切り替わる境目に小計行を挟んで、
                    // 「ウェブ売上」と「補助金事業の売上」を視覚的に分ける。
                    const nextCat = categories[i + 1]
                    const isLineBoundary = !nextCat || nextCat.businessLine !== cat.businessLine
                    const lineTotal = categories
                      .filter(c => c.businessLine === cat.businessLine)
                      .reduce((s, c) => s + (monthlyTotals.get(c.name)?.[block.key].reduce((a, b) => a + b, 0) ?? 0), 0)
                    return (
                      <Fragment key={cat.name}>
                        <tr className="border-b border-slate-50">
                          <td className="px-3 py-2 font-medium text-slate-700">{cat.name}</td>
                          {arr.map((v, mi) => (
                            <td key={mi} className="px-2 py-2 text-right text-slate-500">
                              {v && block.key === 'confirmed' ? (
                                <button
                                  type="button"
                                  className="hover:underline hover:text-brand-600"
                                  onClick={() => setMonthBreakdown({ month: mi + 1, category: cat.name })}
                                >
                                  {formatAmount(v)}
                                </button>
                              ) : v ? formatAmount(v) : '—'}
                            </td>
                          ))}
                          <td className="px-3 py-2 text-right font-semibold text-slate-900">{formatAmount(total)}</td>
                          <td className="px-3 py-2 text-right text-slate-400">{target ? formatAmount(target) : '—'}</td>
                          <td className={`px-3 py-2 text-right font-medium ${rate === null ? 'text-slate-300' : rate >= 100 ? 'text-emerald-600' : rate >= 60 ? 'text-amber-600' : 'text-rose-500'}`}>
                            {rate === null ? '—' : `${rate}%`}
                          </td>
                        </tr>
                        {isLineBoundary && (
                          <tr key={`${cat.businessLine}-subtotal`} className="border-b border-slate-200 bg-slate-50/50">
                            <td className="px-3 py-1.5 text-xs font-semibold text-slate-500">{BUSINESS_LINE_LABELS[cat.businessLine]} 小計</td>
                            <td colSpan={MONTHS.length} />
                            <td className="px-3 py-1.5 text-right text-xs font-semibold text-slate-600">{formatAmount(lineTotal)}</td>
                            <td colSpan={2} />
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200 bg-slate-50/70">
                    <td className="px-3 py-2 font-semibold text-slate-900">合計</td>
                    {MONTHS.map((m, i) => {
                      const monthTotal = categories.reduce(
                        (s, cat) => s + (monthlyTotals.get(cat.name)?.[block.key][i] ?? 0), 0
                      )
                      return (
                        <td key={m} className="px-2 py-2 text-right font-semibold text-slate-900">
                          {monthTotal && block.key === 'confirmed' ? (
                            <button
                              type="button"
                              className="hover:underline"
                              onClick={() => setMonthBreakdown({ month: i + 1, category: null })}
                            >
                              {formatAmount(monthTotal)}
                            </button>
                          ) : monthTotal ? formatAmount(monthTotal) : '—'}
                        </td>
                      )
                    })}
                    {(() => {
                      const grandTotal = categories.reduce(
                        (s, cat) => s + (monthlyTotals.get(cat.name)?.[block.key].reduce((a, b) => a + b, 0) ?? 0), 0
                      )
                      const grandTarget = categories.reduce((s, c) => s + annualTargetAmount(c), 0)
                      const grandRate = grandTarget ? Math.round((grandTotal / grandTarget) * 100) : null
                      return (
                        <>
                          <td className="px-3 py-2 text-right font-semibold text-slate-900">{formatAmount(grandTotal)}</td>
                          <td className="px-3 py-2 text-right font-semibold text-slate-500">{formatAmount(grandTarget)}</td>
                          <td className={`px-3 py-2 text-right font-semibold ${grandRate === null ? 'text-slate-300' : grandRate >= 100 ? 'text-emerald-600' : grandRate >= 60 ? 'text-amber-600' : 'text-rose-500'}`}>
                            {grandRate === null ? '—' : `${grandRate}%`}
                          </td>
                        </>
                      )
                    })()}
                  </tr>
                </tfoot>
              </table>
            </div>
          ))}
        </div>
      )}

      {tab === 'contracts' && (
        <div className="card overflow-x-auto p-0">
          <table className="w-full min-w-[800px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs text-slate-400">
                <th className="px-3 py-2.5">顧客</th>
                <th className="px-3 py-2.5">カテゴリ</th>
                <th className="px-3 py-2.5 text-right">月額（税抜）</th>
                <th className="px-3 py-2.5">開始月</th>
                <th className="px-3 py-2.5">終了月</th>
                <th className="px-3 py-2.5">売上台帳への反映</th>
                <th className="px-3 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {contracts.map(c => (
                <tr key={c.id} className="border-b border-slate-50 hover:bg-slate-50/60">
                  <td className="px-3 py-2.5">{c.payer_name}</td>
                  <td className="px-3 py-2.5">{c.category}</td>
                  <td className="px-3 py-2.5 text-right font-medium">{formatAmount(c.monthly_amount_excl_tax)}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{c.start_month.slice(0, 7)}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{c.end_month ? c.end_month.slice(0, 7) : '継続中'}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap text-slate-500">
                    {c.last_generated_month ? `${c.last_generated_month.slice(0, 7)}分まで反映済み` : '未反映'}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap text-right">
                    <button className="text-xs font-medium text-brand-600 hover:underline" onClick={() => openEditContract(c)}>編集</button>
                    <button className="ml-2 text-xs font-medium text-rose-600 hover:underline" onClick={() => handleDeleteContract(c.id)}>削除</button>
                  </td>
                </tr>
              ))}
              {!loading && contracts.length === 0 && (
                <tr><td colSpan={7} className="py-10 text-center text-sm text-slate-300">月額契約はまだありません</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'referral' && <AgencyPayoutsPanel />}

      {tab === 'pl' && <ProfitLossTab ledgerRows={rows} />}

      {tab === 'goals' && (
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-2">
            <button className="btn-secondary text-sm" onClick={() => setYear(y => y - 1)}>← {year - 1}年</button>
            <span className="text-sm font-semibold text-slate-700">{year}年</span>
            <button className="btn-secondary text-sm" onClick={() => setYear(y => y + 1)}>{year + 1}年 →</button>
          </div>

          {goalsSavedMsg && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{goalsSavedMsg}</div>
          )}

          <div className="card p-5">
            <h3 className="text-sm font-semibold text-slate-900">全体KGI（{year}年）</h3>
            <p className="mt-0.5 text-xs text-slate-400">Excel「入力_前提」シートの全体KGI相当。会社全体の年間目標です。</p>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700">年商目標（円）</label>
                <input
                  type="number" className="input" value={settingsDraft.annual_target_amount}
                  onChange={e => setSettingsDraft(s => ({ ...s, annual_target_amount: Number(e.target.value) }))}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700">粗利率目標（%）</label>
                <input
                  type="number" step="0.1" className="input" value={Math.round(settingsDraft.target_gross_margin_rate * 1000) / 10}
                  onChange={e => setSettingsDraft(s => ({ ...s, target_gross_margin_rate: Number(e.target.value) / 100 }))}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700">役員報酬（月額・円）</label>
                <input
                  type="number" className="input" value={settingsDraft.executive_compensation_monthly ?? 0}
                  onChange={e => setSettingsDraft(s => ({ ...s, executive_compensation_monthly: Number(e.target.value) }))}
                />
              </div>
            </div>
            <div className="mt-4 flex justify-end">
              <button type="button" disabled={goalsSaving} className="btn-primary text-sm" onClick={handleSaveSettings}>
                {goalsSaving ? '保存中...' : '全体KGIを保存'}
              </button>
            </div>
          </div>

          <div className="card overflow-x-auto p-0">
            <div className="border-b border-slate-100 px-4 py-3">
              <h3 className="text-sm font-semibold text-slate-900">商品カテゴリ別 前提（{year}年）</h3>
              <p className="mt-0.5 text-xs text-slate-400">Excel「入力_前提」シートの商品別前提相当。件数×単価（月額のカテゴリは×12）が年間目標売上になります。</p>
            </div>
            <table className="w-full min-w-[900px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs text-slate-400">
                  <th className="px-3 py-2.5">項目</th>
                  <th className="px-3 py-2.5 text-right">目標件数/社数</th>
                  <th className="px-3 py-2.5 text-right">単価{'（月額のものは月額）'}</th>
                  <th className="px-3 py-2.5 text-right">原価率（%）</th>
                  <th className="px-3 py-2.5">備考</th>
                </tr>
              </thead>
              <tbody>
                {categories.map(cat => {
                  const d = categoryDraft[cat.name]
                  if (!d) return null
                  return (
                    <tr key={cat.name} className="border-b border-slate-50">
                      <td className="px-3 py-2.5 font-medium text-slate-700 whitespace-nowrap">
                        {cat.name}{cat.isMonthly && <span className="ml-1 badge bg-slate-100 text-slate-500 text-[10px]">月額×12</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <input type="number" className="input w-24 text-right" value={d.targetCount}
                          onChange={e => setCategoryDraft(prev => ({ ...prev, [cat.name]: { ...prev[cat.name]!, targetCount: Number(e.target.value) } }))} />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <input type="number" className="input w-28 text-right" value={d.unitPrice}
                          onChange={e => setCategoryDraft(prev => ({ ...prev, [cat.name]: { ...prev[cat.name]!, unitPrice: Number(e.target.value) } }))} />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <input type="number" step="0.1" className="input w-20 text-right" value={Math.round(d.costRate * 1000) / 10}
                          onChange={e => setCategoryDraft(prev => ({ ...prev, [cat.name]: { ...prev[cat.name]!, costRate: Number(e.target.value) / 100 } }))} />
                      </td>
                      <td className="px-3 py-2.5">
                        <input className="input" value={d.memo}
                          onChange={e => setCategoryDraft(prev => ({ ...prev, [cat.name]: { ...prev[cat.name]!, memo: e.target.value } }))} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <div className="flex justify-end px-4 py-3">
              <button type="button" disabled={goalsSaving} className="btn-primary text-sm" onClick={handleSaveCategoryTargets}>
                {goalsSaving ? '保存中...' : 'カテゴリ別目標を保存'}
              </button>
            </div>
          </div>

          <div className="card overflow-x-auto p-0">
            <div className="border-b border-slate-100 px-4 py-3">
              <h3 className="text-sm font-semibold text-slate-900">年間KGI（自動計算）</h3>
              <p className="mt-0.5 text-xs text-slate-400">上の前提から自動計算した目標売上・目標原価・目標粗利です（保存すると最新の値に更新されます）。</p>
            </div>
            <table className="w-full min-w-[800px] text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-left text-slate-400">
                  <th className="px-3 py-2">項目</th>
                  <th className="px-3 py-2 text-right">目標件数/社数</th>
                  <th className="px-3 py-2 text-right">単価</th>
                  <th className="px-3 py-2 text-right">目標売上</th>
                  <th className="px-3 py-2 text-right">原価率</th>
                  <th className="px-3 py-2 text-right">目標原価</th>
                  <th className="px-3 py-2 text-right">目標粗利</th>
                  <th className="px-3 py-2 text-right">粗利率</th>
                </tr>
              </thead>
              <tbody>
                {categories.map(cat => {
                  const targetSales = annualTargetAmount(cat)
                  const targetCost = Math.round(targetSales * cat.costRate)
                  const targetProfit = targetSales - targetCost
                  const marginRate = targetSales ? Math.round((targetProfit / targetSales) * 1000) / 10 : 0
                  return (
                    <tr key={cat.name} className="border-b border-slate-50">
                      <td className="px-3 py-2 font-medium text-slate-700">{cat.name}</td>
                      <td className="px-3 py-2 text-right text-slate-500">{cat.annualTargetCount}</td>
                      <td className="px-3 py-2 text-right text-slate-500">{formatAmount(cat.unitPrice)}</td>
                      <td className="px-3 py-2 text-right font-semibold text-slate-900">{formatAmount(targetSales)}</td>
                      <td className="px-3 py-2 text-right text-slate-500">{Math.round(cat.costRate * 1000) / 10}%</td>
                      <td className="px-3 py-2 text-right text-slate-500">{formatAmount(targetCost)}</td>
                      <td className="px-3 py-2 text-right font-medium text-emerald-700">{formatAmount(targetProfit)}</td>
                      <td className="px-3 py-2 text-right text-slate-500">{marginRate}%</td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                {(() => {
                  const totalSales = categories.reduce((s, c) => s + annualTargetAmount(c), 0)
                  const totalCost = categories.reduce((s, c) => s + Math.round(annualTargetAmount(c) * c.costRate), 0)
                  const totalProfit = totalSales - totalCost
                  const totalMarginRate = totalSales ? Math.round((totalProfit / totalSales) * 1000) / 10 : 0
                  return (
                    <tr className="border-t border-slate-200 bg-slate-50/70">
                      <td className="px-3 py-2 font-semibold text-slate-900">合計</td>
                      <td className="px-3 py-2" />
                      <td className="px-3 py-2" />
                      <td className="px-3 py-2 text-right font-semibold text-slate-900">{formatAmount(totalSales)}</td>
                      <td className="px-3 py-2" />
                      <td className="px-3 py-2 text-right font-semibold text-slate-900">{formatAmount(totalCost)}</td>
                      <td className="px-3 py-2 text-right font-semibold text-emerald-700">{formatAmount(totalProfit)}</td>
                      <td className="px-3 py-2 text-right font-semibold text-slate-900">{totalMarginRate}%</td>
                    </tr>
                  )
                })()}
              </tfoot>
            </table>
            {(() => {
              const totalSales = categories.reduce((s, c) => s + annualTargetAmount(c), 0)
              const totalProfit = totalSales - categories.reduce((s, c) => s + Math.round(annualTargetAmount(c) * c.costRate), 0)
              const marginTargetAmount = Math.round(mergedSettings.annual_target_amount * mergedSettings.target_gross_margin_rate)
              const diff = totalSales - mergedSettings.annual_target_amount
              return (
                <div className="grid grid-cols-1 gap-3 border-t border-slate-100 p-4 text-xs sm:grid-cols-4">
                  <div>
                    <p className="text-slate-400">年商目標（入力）</p>
                    <p className="mt-0.5 font-semibold text-slate-900">{formatAmount(mergedSettings.annual_target_amount)}</p>
                  </div>
                  <div>
                    <p className="text-slate-400">目標売上合計（上表）</p>
                    <p className={`mt-0.5 font-semibold ${diff < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                      {formatAmount(totalSales)}{diff !== 0 && ` （${diff > 0 ? '+' : ''}${formatAmount(diff)}）`}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-400">目標粗利（上表）</p>
                    <p className="mt-0.5 font-semibold text-slate-900">{formatAmount(totalProfit)}</p>
                  </div>
                  <div>
                    <p className="text-slate-400">粗利目標（年商×粗利率）</p>
                    <p className="mt-0.5 font-semibold text-slate-900">{formatAmount(marginTargetAmount)}</p>
                  </div>
                </div>
              )
            })()}
          </div>
        </div>
      )}

      <Modal
        title={editingContract ? '月額契約を編集' : '月額契約を追加'}
        open={contractModalOpen}
        onClose={() => setContractModalOpen(false)}
      >
        <form onSubmit={handleSubmitContract} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">顧客 *</label>
              <input name="payer_name" required className="input" defaultValue={editingContract?.payer_name ?? ''} placeholder="イチヤ" />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">カテゴリ *</label>
              <select name="category" required className="input" defaultValue={editingContract?.category ?? 'SEO支援'}>
                {REVENUE_CATEGORY_NAMES.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <TaxAmountInput name="monthly_amount_excl_tax" label="月額 *" defaultValueExclTax={editingContract?.monthly_amount_excl_tax} />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">開始月 *</label>
              <input
                name="start_month" type="month" required className="input"
                defaultValue={editingContract?.start_month?.slice(0, 7) ?? ''}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">終了月（空欄なら継続中）</label>
              <input
                name="end_month" type="month" className="input"
                defaultValue={editingContract?.end_month?.slice(0, 7) ?? ''}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-sm font-medium text-slate-700">メモ</label>
              <input name="memo" className="input" defaultValue={editingContract?.memo ?? ''} />
            </div>
          </div>
          <p className="text-xs text-slate-400">
            保存すると、開始月〜当月（終了月があればそこまで）の未反映分が売上台帳に自動追加されます。
          </p>
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <button type="button" className="btn-secondary text-sm" onClick={() => setContractModalOpen(false)}>キャンセル</button>
            <button type="submit" disabled={saving} className="btn-primary text-sm">
              {saving ? '保存中...' : '保存'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        title={breakdownFilter === 'confirmed' ? `確定実績の内訳（${year}年）` : `売上予測の内訳（${year}年）`}
        open={breakdownFilter !== null}
        onClose={() => setBreakdownFilter(null)}
      >
        {breakdownFilter === 'all' && (
          <div className="mb-3 flex items-center gap-1 rounded-xl border border-slate-200 p-1 text-xs">
            {[
              { key: 'all' as const,       label: 'すべて' },
              { key: 'confirmed' as const, label: '確定' },
              { key: 'forecast' as const,  label: '見込み' },
            ].map(t => (
              <button
                key={t.key}
                type="button"
                onClick={() => setBreakdownStatusTab(t.key)}
                className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
                  breakdownStatusTab === t.key
                    ? 'bg-brand-600 text-white'
                    : 'text-slate-500 hover:bg-slate-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
        <div className="max-h-[60vh] overflow-y-auto overflow-x-auto">
          <table className="w-full min-w-[520px] text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-left text-slate-400">
                <th className="px-2 py-2">日付</th>
                <th className="px-2 py-2">顧客</th>
                <th className="px-2 py-2">カテゴリ</th>
                <th className="px-2 py-2 text-right">金額</th>
                <th className="px-2 py-2">区分</th>
                <th className="px-2 py-2">根拠</th>
              </tr>
            </thead>
            <tbody>
              {breakdownRows.map(r => (
                <tr
                  key={r.id}
                  className={`border-b border-slate-50 ${r.projectId ? 'cursor-pointer hover:bg-slate-50' : ''}`}
                  onClick={r.projectId ? () => router.push(`/projects/${r.projectId}`) : undefined}
                  title={r.projectId ? '案件詳細を開く' : undefined}
                >
                  <td className="px-2 py-2 whitespace-nowrap">{r.entry_date}</td>
                  <td className="px-2 py-2">
                    {r.payer_name}
                    {r.projectId && <span className="ml-1 text-slate-300">›</span>}
                  </td>
                  <td className="px-2 py-2">{r.category}</td>
                  <td className="px-2 py-2 text-right font-medium">{formatAmount(r.amount_excl_tax)}</td>
                  <td className="px-2 py-2">
                    <span className={`badge text-xs ${r.status === 'confirmed' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                      {r.status === 'confirmed' ? '確定' : '見込み'}
                    </span>
                  </td>
                  <td className="px-2 py-2 text-slate-500">
                    {r.memo ??
                      (r.id.startsWith('pipeline-') ? 'パイプライン見込み'
                        : r.id.startsWith('contract-forecast-') ? '月額契約の見込み'
                        : r.source === 'project' ? '案件由来'
                        : '手入力')}
                  </td>
                </tr>
              ))}
              {breakdownRows.length === 0 && (
                <tr><td colSpan={6} className="py-8 text-center text-slate-300">該当する明細はありません</td></tr>
              )}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-200 bg-slate-50/70">
                <td colSpan={3} className="px-2 py-2 font-semibold text-slate-900">合計</td>
                <td className="px-2 py-2 text-right font-semibold text-slate-900">
                  {formatAmount(breakdownRows.reduce((s, r) => s + r.amount_excl_tax, 0))}
                </td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
      </Modal>

      <Modal
        title={countBreakdown
          ? `${countBreakdown.category}の顧客一覧（${year}年・${countBreakdown.status === 'confirmed' ? '確定' : '確定＋見込み'}）`
          : ''}
        open={countBreakdown !== null}
        onClose={() => setCountBreakdown(null)}
      >
        <CountBreakdownList
          items={countBreakdown
            ? [...((countBreakdown.status === 'confirmed'
                ? categoryCounts.get(countBreakdown.category)?.confirmed
                : categoryCounts.get(countBreakdown.category)?.withForecast)?.values() ?? [])]
            : []}
          projects={projects}
          customers={customers}
          manual={manual}
          onSaveEntry={async (id, patch) => {
            await updateRevenueEntryQuick(id, patch)
            setManual(prev => prev.map(m => m.id === id ? { ...m, ...patch } : m))
          }}
          onOpen={id => router.push(`/projects/${id}`)}
          onOpenCustomer={id => router.push(`/customers/${id}`)}
          onSave={async (id, patch) => {
            await updateProjectQuick(id, patch)
            setProjects(prev => prev.map(p => p.id === id ? { ...p, ...patch } : p))
          }}
        />
      </Modal>

      <Modal
        title={monthBreakdown
          ? `${monthBreakdown.month}月の内訳${monthBreakdown.category ? `（${monthBreakdown.category}）` : ''}`
          : ''}
        open={monthBreakdown !== null}
        onClose={() => setMonthBreakdown(null)}
      >
        <div className="max-h-[60vh] overflow-y-auto overflow-x-auto">
          <table className="w-full min-w-[520px] text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-left text-slate-400">
                <th className="px-2 py-2">日付</th>
                <th className="px-2 py-2">顧客</th>
                <th className="px-2 py-2">カテゴリ</th>
                <th className="px-2 py-2 text-right">金額</th>
                <th className="px-2 py-2">根拠</th>
              </tr>
            </thead>
            <tbody>
              {monthBreakdownRows.map(r => (
                <tr
                  key={r.id}
                  className={`border-b border-slate-50 ${r.projectId ? 'cursor-pointer hover:bg-slate-50' : ''}`}
                  onClick={r.projectId ? () => router.push(`/projects/${r.projectId}`) : undefined}
                  title={r.projectId ? '案件詳細を開く' : undefined}
                >
                  <td className="px-2 py-2 whitespace-nowrap">{r.entry_date}</td>
                  <td className="px-2 py-2">
                    {r.payer_name}
                    {r.projectId && <span className="ml-1 text-slate-300">›</span>}
                  </td>
                  <td className="px-2 py-2">{r.category}</td>
                  <td className="px-2 py-2 text-right font-medium">{formatAmount(r.amount_excl_tax)}</td>
                  <td className="px-2 py-2 text-slate-500">
                    {r.memo ??
                      (r.id.startsWith('pipeline-') ? 'パイプライン見込み'
                        : r.id.startsWith('contract-forecast-') ? '月額契約の見込み'
                        : r.source === 'project' ? '案件由来'
                        : '手入力')}
                  </td>
                </tr>
              ))}
              {monthBreakdownRows.length === 0 && (
                <tr><td colSpan={5} className="py-8 text-center text-slate-300">該当する明細はありません</td></tr>
              )}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-200 bg-slate-50/70">
                <td colSpan={3} className="px-2 py-2 font-semibold text-slate-900">合計</td>
                <td className="px-2 py-2 text-right font-semibold text-slate-900">
                  {formatAmount(monthBreakdownRows.reduce((s, r) => s + r.amount_excl_tax, 0))}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </Modal>

      <Modal
        title={lineBreakdown
          ? `${BUSINESS_LINE_LABELS[lineBreakdown.line]}の内訳（${year}年・${lineBreakdown.status === 'confirmed' ? '確定実績' : '確定＋見込み'}）`
          : ''}
        open={lineBreakdown !== null}
        onClose={() => setLineBreakdown(null)}
      >
        <div className="max-h-[60vh] overflow-y-auto overflow-x-auto">
          <table className="w-full min-w-[520px] text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-left text-slate-400">
                <th className="px-2 py-2">日付</th>
                <th className="px-2 py-2">顧客</th>
                <th className="px-2 py-2">カテゴリ</th>
                <th className="px-2 py-2 text-right">金額</th>
                <th className="px-2 py-2">区分</th>
                <th className="px-2 py-2">根拠</th>
              </tr>
            </thead>
            <tbody>
              {lineBreakdownRows.map(r => (
                <tr
                  key={r.id}
                  className={`border-b border-slate-50 ${r.projectId ? 'cursor-pointer hover:bg-slate-50' : ''}`}
                  onClick={r.projectId ? () => router.push(`/projects/${r.projectId}`) : undefined}
                  title={r.projectId ? '案件詳細を開く' : undefined}
                >
                  <td className="px-2 py-2 whitespace-nowrap">{r.entry_date}</td>
                  <td className="px-2 py-2">
                    {r.payer_name}
                    {r.projectId && <span className="ml-1 text-slate-300">›</span>}
                  </td>
                  <td className="px-2 py-2">{r.category}</td>
                  <td className="px-2 py-2 text-right font-medium">{formatAmount(r.amount_excl_tax)}</td>
                  <td className="px-2 py-2">
                    <span className={`badge text-xs ${r.status === 'confirmed' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                      {r.status === 'confirmed' ? '確定' : '見込み'}
                    </span>
                  </td>
                  <td className="px-2 py-2 text-slate-500">
                    {r.memo ??
                      (r.id.startsWith('pipeline-') ? 'パイプライン見込み'
                        : r.id.startsWith('contract-forecast-') ? '月額契約の見込み'
                        : r.source === 'project' ? '案件由来'
                        : '手入力')}
                  </td>
                </tr>
              ))}
              {lineBreakdownRows.length === 0 && (
                <tr><td colSpan={6} className="py-8 text-center text-slate-300">該当する明細はありません</td></tr>
              )}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-200 bg-slate-50/70">
                <td colSpan={3} className="px-2 py-2 font-semibold text-slate-900">合計</td>
                <td className="px-2 py-2 text-right font-semibold text-slate-900">
                  {formatAmount(lineBreakdownRows.reduce((s, r) => s + r.amount_excl_tax, 0))}
                </td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
      </Modal>

      <Modal title={editing ? '売上を編集' : '売上を追加'} open={modalOpen} onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">日付 *</label>
              <input name="entry_date" type="date" required className="input" defaultValue={editing?.entry_date ?? ''} onChange={e => changeEntryDate(e.currentTarget.value)} />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">顧客 *</label>
              <input name="payer_name" required className="input" defaultValue={editing?.payer_name ?? ''} placeholder="カ）〇〇" />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">顧客管理との紐付け（任意）</label>
              <select
                name="customer_id"
                className="input"
                defaultValue={editing?.customer_id ?? ''}
                onChange={e => {
                  const customer = customers.find(c => c.id === e.currentTarget.value)
                  const form = e.currentTarget.form
                  const nameInput = form?.elements.namedItem('payer_name') as HTMLInputElement | null
                  if (customer && nameInput && !nameInput.value.trim()) nameInput.value = customer.company_name
                }}
              >
                <option value="">紐付けなし</option>
                {customers.map(c => <option key={c.id} value={c.id}>{c.company_name}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">カテゴリ *</label>
              <select name="category" required className="input" value={entryCategory} onChange={e => setEntryCategory(e.currentTarget.value)}>
                {!entryCategory && <option value="">選んでください</option>}
                {entryCategoryNames.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">区分 *</label>
              <select name="status" required className="input" defaultValue={editing?.status ?? 'confirmed'}>
                <option value="confirmed">確定</option>
                <option value="forecast">見込み</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">金額の種別</label>
              <select name="fee_type" className="input" defaultValue={editing?.fee_type ?? ''}>
                <option value="">未選択（該当なし）</option>
                <option value="base_fee">基本料金</option>
                <option value="success_fee">成功報酬</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <TaxAmountInput name="amount_excl_tax" label="金額 *" defaultValueExclTax={editing?.amount_excl_tax} />
            </div>
            <div className="sm:col-span-2 rounded-xl border border-slate-100 bg-slate-50/60 p-3">
              <p className="mb-2 text-xs font-semibold text-slate-500">経費内訳（任意）</p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700">経費カテゴリ</label>
                  <select
                    name="expense_category" className="input"
                    value={expenseCategoryDraft}
                    onChange={e => setExpenseCategoryDraft(e.target.value)}
                  >
                    <option value="">なし</option>
                    {EXPENSE_CATEGORIES.map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700">経費金額</label>
                  <input
                    name="expense_amount" type="number" className="input"
                    defaultValue={editing?.expense_amount ?? ''}
                  />
                </div>
                {expenseCategoryDraft === '外注費' && (
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-slate-700">外注先・担当</label>
                    <select
                      name="expense_vendor" className="input"
                      value={expenseVendorChoice}
                      onChange={e => setExpenseVendorChoice(e.target.value)}
                    >
                      <option value="">未選択</option>
                      {EXPENSE_VENDORS.map(n => <option key={n} value={n}>{n}</option>)}
                      <option value="__other__">その他（自由入力）</option>
                    </select>
                    {expenseVendorChoice === '__other__' && (
                      <input
                        name="expense_vendor_other" className="input mt-2" placeholder="外注先・担当者名"
                        defaultValue={editing?.expense_vendor && !(EXPENSE_VENDORS as readonly string[]).includes(editing.expense_vendor) ? editing.expense_vendor : ''}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">入金予定日</label>
              <input name="payment_due_date" type="date" className="input" defaultValue={editing?.payment_due_date ?? ''} />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">入金日（実績）</label>
              <input name="payment_received_date" type="date" className="input" defaultValue={editing?.payment_received_date ?? ''} />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-sm font-medium text-slate-700">メモ</label>
              <input name="memo" className="input" defaultValue={editing?.memo ?? ''} />
            </div>
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <button type="button" className="btn-secondary text-sm" onClick={() => setModalOpen(false)}>キャンセル</button>
            <button type="submit" disabled={saving} className="btn-primary text-sm">
              {saving ? '保存中...' : '保存'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
