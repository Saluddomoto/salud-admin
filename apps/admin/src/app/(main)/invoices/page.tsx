'use client'

import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Modal } from '@/components/Modal'
import { useAuth } from '@/hooks/useAuth'
import {
  fetchInvoices, insertInvoice, updateInvoice, deleteInvoice, fetchCustomers,
  fetchInvoiceNoteTemplates, insertInvoiceNoteTemplate, deleteInvoiceNoteTemplate,
  fetchProjects, updateZestasBilledDate, AuthExpiredError,
  type DbInvoice, type DbCustomer, type InvoiceItem, type InvoiceInput, type InvoiceDocType, type InvoiceIssuer,
  type DbInvoiceNoteTemplate,
} from '@/lib/db'
import {
  defaultNotes, defaultGreeting, DOC_TYPE_LABELS, ISSUER_LABELS, computeTotals, formatYen, formatJaDate, openInvoiceWindow, invoiceToPdfBase64,
  copyInvoiceToClipboard, emptyItem,
} from '@/lib/invoiceDocument'
import { buildZestasBillingItems, monthLabel, type ZestasBillingItem } from '@/lib/zestasBilling'

const DOC_TYPES: InvoiceDocType[] = ['invoice', 'estimate']
const ISSUERS: InvoiceIssuer[] = ['salud', 'zestas']
const DUE_DATE_LABELS: Record<InvoiceDocType, string> = {
  invoice: '支払期日',
  estimate: '見積有効期限',
}

function todayIso(): string {
  return new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
}

function pdfFileName(inv: DbInvoice): string {
  return `${DOC_TYPE_LABELS[inv.doc_type]}_${inv.invoice_no}_${inv.billing_name}.pdf`.replace(/[\/:*?"<>|]/g, '_')
}

function jstNow(): { y: number; m: number } {
  const d = new Date(Date.now() + 9 * 3600_000)
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1 }
}

function isInMonth(isoDate: string, y: number, m: number): boolean {
  const [dy, dm] = isoDate.split('-').map(Number)
  return dy === y && dm === m
}

type FormState = {
  doc_type: InvoiceDocType
  issuer: InvoiceIssuer
  greeting: string
  customer_id: string | null
  billing_name: string
  issue_date: string
  due_date: string
  tax_rate: number
  items: InvoiceItem[]
  notes: string
}

function emptyForm(docType: InvoiceDocType = 'invoice'): FormState {
  return {
    doc_type: docType,
    issuer: 'salud',
    greeting: defaultGreeting(docType),
    customer_id: null,
    billing_name: '',
    issue_date: todayIso(),
    due_date: '',
    tax_rate: 10,
    items: [emptyItem()],
    notes: defaultNotes('salud'),
  }
}

function formToInput(form: FormState): InvoiceInput {
  return {
    doc_type: form.doc_type,
    issuer: form.issuer,
    greeting: form.greeting.trim() && form.greeting !== defaultGreeting(form.doc_type) ? form.greeting : null,
    customer_id: form.customer_id,
    billing_name: form.billing_name.trim(),
    issue_date: form.issue_date,
    due_date: form.due_date || null,
    tax_rate: form.tax_rate,
    items: form.items.filter(it => it.name.trim() || it.quantity || it.unit_price),
    notes: form.notes,
  }
}

const NOTICE_FORM_TEXT = '【注意事項確認フォーム】\n  https://forms.gle/JjS8DD16XXjxn3vZA'

function NoticeFormCopyCard() {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(NOTICE_FORM_TEXT)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // clipboard unavailable — silently ignore
    }
  }

  return (
    <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-slate-800">【注意事項確認フォーム】</p>
        <p className="truncate text-xs text-slate-400">https://forms.gle/JjS8DD16XXjxn3vZA</p>
      </div>
      <button type="button" onClick={handleCopy} className="btn-secondary shrink-0 text-sm">
        {copied ? 'コピーしました ✓' : 'コピー'}
      </button>
    </div>
  )
}

function CustomerFillPicker({ customers, onPick }: {
  customers: DbCustomer[]
  onPick: (customer: DbCustomer) => void
}) {
  if (customers.length === 0) return null
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <label className="mb-1.5 block text-xs font-medium text-slate-500">顧客登録情報から入力（会社名を請求先に自動で入れます）</label>
      <select
        defaultValue=""
        onChange={e => {
          const c = customers.find(x => x.id === e.target.value)
          if (c) onPick(c)
          e.target.value = ''
        }}
        className="input text-sm"
      >
        <option value="" disabled>顧客を選択...</option>
        {customers.map(c => <option key={c.id} value={c.id}>{c.company_name}</option>)}
      </select>
    </div>
  )
}

// 請求書作成時に、ゼスタス請求リストの未請求項目を選んで請求書の項目に取り込む。
// 選んだ項目は、保存時に「請求済」にできる（チェックを外せばしない）。
// 保存に失敗したときの表示。ログインの有効期限切れは、対処（再ログイン）が分かる文言にする。
function saveErrorMessage(e: unknown): string {
  if (e instanceof AuthExpiredError) {
    return 'ログインの有効期限が切れたため保存できませんでした。入力内容をメモしてから、画面左下のログアウトボタンからログアウトし、再ログインして、もう一度作成してください。'
  }
  const detail = e instanceof Error ? e.message : (e as { message?: string } | null)?.message
  return detail ? `保存に失敗しました（${detail}）` : '保存に失敗しました'
}

function ZestasItemPicker({ picked, setPicked, markBilled, setMarkBilled, items, setItems, addressedToZestas, onAdded }: {
  // 請求先がゼスタス宛てのとき true。自動で開いて、取り込める旨を案内する
  addressedToZestas?: boolean
  // 項目を取り込んだ直後に呼ばれる（請求先を株式会社ゼスタスにするため）
  onAdded?: () => void
  picked: ZestasBillingItem[]
  setPicked: (v: ZestasBillingItem[]) => void
  markBilled: boolean
  setMarkBilled: (v: boolean) => void
  items: InvoiceItem[]
  setItems: (items: InvoiceItem[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState<ZestasBillingItem[] | null>(null)
  const [month, setMonth] = useState('all')
  const [sel, setSel] = useState<Set<string>>(new Set())

  // 請求先がゼスタス宛てになったら自動で開く（閉じ直した場合は、宛先が変わるまで開き直さない）
  useEffect(() => {
    if (addressedToZestas) setOpen(true)
  }, [addressedToZestas])

  useEffect(() => {
    if (!open || all) return
    fetchProjects().then(p => setAll(buildZestasBillingItems(p).filter(it => !it.billedDate))).catch(() => setAll([]))
  }, [open, all])

  const pickedKeys = new Set(picked.map(p => p.key))
  const available = (all ?? []).filter(it => !pickedKeys.has(it.key))
  const months = Array.from(new Set(available.map(it => it.month)))
  const shown = available.filter(it => month === 'all' || it.month === month)
  const toggle = (key: string) => setSel(prev => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n })
  const allShownSelected = shown.length > 0 && shown.every(it => sel.has(it.key))
  const selectedItems = available.filter(it => sel.has(it.key))
  const selectedTotal = selectedItems.reduce((sum, it) => sum + it.amount, 0)

  const addSelected = () => {
    if (selectedItems.length === 0) return
    const newRows: InvoiceItem[] = selectedItems.map(it => ({ name: it.invoiceName, work: it.invoiceWork, quantity: 1, unit_price: it.amount }))
    const onlyEmpty = items.length === 1 && !items[0]!.name.trim() && !items[0]!.unit_price
    setItems(onlyEmpty ? newRows : [...items, ...newRows])
    setPicked([...picked, ...selectedItems])
    setSel(new Set())
    onAdded?.()
  }

  return (
    <div className="rounded-xl border border-orange-200 bg-orange-50/50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="text-sm font-semibold text-orange-700 hover:underline" onClick={() => setOpen(o => !o)}>
          {open ? '▼' : '▶'} ゼスタス請求リストから項目を選ぶ
          {addressedToZestas && <span className="ml-2 text-xs font-normal text-orange-600">ゼスタス宛てです。契約案件の項目を取り込めます</span>}
        </button>
        {picked.length > 0 && (
          <label className="flex items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" checked={markBilled} onChange={e => setMarkBilled(e.target.checked)} className="rounded border-slate-300" />
            取り込んだ {picked.length} 件を、保存時に「請求済」にする
          </label>
        )}
      </div>
      {open && (
        <div className="mt-3 space-y-2">
          {all === null ? <p className="text-xs text-slate-400">読み込み中...</p> : available.length === 0 ? (
            <p className="text-xs text-slate-400">未請求の項目はありません</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select className="input h-8 w-auto py-0 text-xs" value={month} onChange={e => setMonth(e.target.value)}>
                  <option value="all">すべての月</option>
                  {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
                </select>
                <label className="flex items-center gap-1.5 text-slate-600">
                  <input type="checkbox" checked={allShownSelected} onChange={e => setSel(prev => {
                    const n = new Set(prev); shown.forEach(it => e.target.checked ? n.add(it.key) : n.delete(it.key)); return n
                  })} className="rounded border-slate-300" />
                  表示中をすべて選択
                </label>
              </div>
              <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-100 bg-white">
                {shown.map(it => (
                  <label key={it.key} className="flex cursor-pointer items-center gap-3 border-b border-slate-50 px-3 py-2 text-sm last:border-0 hover:bg-slate-50">
                    <input type="checkbox" checked={sel.has(it.key)} onChange={() => toggle(it.key)} className="rounded border-slate-300" />
                    <span className="w-24 flex-shrink-0 text-xs text-slate-400">{monthLabel(it.month)}</span>
                    <span className="min-w-0 flex-1 truncate">{it.customerName}<span className="ml-2 text-xs text-slate-400">{it.subsidyName}・{it.kind === 'base' ? '基本料金' : '成功報酬'}</span></span>
                    <span className="flex-shrink-0 font-medium text-slate-800">{formatYen(it.amount)}</span>
                  </label>
                ))}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-500">選択中 {selectedItems.length} 件・合計 {formatYen(selectedTotal)}（税抜）</span>
                <button type="button" className="btn-primary text-sm" disabled={selectedItems.length === 0} onClick={addSelected}>選んだ項目を請求書に追加</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function ItemsEditor({ items, setItems }: {
  items: InvoiceItem[]
  setItems: (items: InvoiceItem[]) => void
}) {
  const update = (idx: number, patch: Partial<InvoiceItem>) => {
    setItems(items.map((it, i) => i === idx ? { ...it, ...patch } : it))
  }
  const remove = (idx: number) => setItems(items.filter((_, i) => i !== idx))
  const add = () => setItems([...items, emptyItem()])
  const move = (idx: number, dir: -1 | 1) => {
    const target = idx + dir
    if (target < 0 || target >= items.length) return
    const next = [...items]
    const tmp = next[idx]!
    next[idx] = next[target]!
    next[target] = tmp
    setItems(next)
  }

  return (
    <div className="space-y-3">
      <label className="block text-sm font-medium text-slate-700">明細</label>
      {items.map((it, idx) => (
        <div key={idx} className="rounded-lg border border-slate-200 p-3">
          <div className="mb-2 flex items-center gap-2">
            <div className="flex shrink-0 flex-col">
              <button
                type="button"
                onClick={() => move(idx, -1)}
                disabled={idx === 0}
                className="text-slate-400 hover:text-slate-700 disabled:opacity-25"
                aria-label="上に移動"
              >
                ▲
              </button>
              <button
                type="button"
                onClick={() => move(idx, 1)}
                disabled={idx === items.length - 1}
                className="text-slate-400 hover:text-slate-700 disabled:opacity-25"
                aria-label="下に移動"
              >
                ▼
              </button>
            </div>
            <div className="grid flex-1 grid-cols-2 gap-2">
              <textarea
                placeholder="項目" value={it.name} rows={1}
                onChange={e => update(idx, { name: e.target.value })}
                className="input resize-y text-sm"
              />
              <div className="relative">
                <textarea
                  placeholder="作業内容" value={it.work} rows={1}
                  onChange={e => update(idx, { work: e.target.value })}
                  className="input resize-y pr-7 text-sm"
                />
                {it.work && (
                  <button
                    type="button"
                    onClick={() => update(idx, { work: '' })}
                    aria-label="作業内容をクリア"
                    className="absolute right-1.5 top-1.5 text-slate-300 hover:text-slate-600"
                  >
                    ×
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <input
                type="number" placeholder="数量" value={it.quantity}
                onChange={e => update(idx, { quantity: Number(e.target.value) })}
                className="input text-sm"
              />
              <p className="mt-0.5 text-xs text-slate-400">数量</p>
            </div>
            <div>
              <input
                type="number" placeholder="単価" value={it.unit_price}
                onChange={e => update(idx, { unit_price: Number(e.target.value) })}
                className="input text-sm"
              />
              <p className="mt-0.5 text-xs text-slate-400">単価</p>
            </div>
            <div className="flex flex-col justify-between">
              <p className="pt-2 text-right text-sm font-medium text-slate-700">{formatYen(it.quantity * it.unit_price)}</p>
              <button
                type="button"
                onClick={() => remove(idx)}
                className="self-end text-xs text-rose-500 hover:text-rose-600"
              >
                削除
              </button>
            </div>
          </div>
        </div>
      ))}
      <button type="button" onClick={add} className="btn-secondary w-full text-sm">＋ 明細行を追加</button>
    </div>
  )
}

function TotalsSummary({ items, taxRate }: { items: InvoiceItem[]; taxRate: number }) {
  const { subtotal, tax, total } = computeTotals(items, taxRate)
  return (
    <div className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
      <div className="flex justify-between text-slate-500"><span>小計</span><span>{formatYen(subtotal)}</span></div>
      <div className="flex justify-between text-slate-500"><span>消費税（{taxRate}%）</span><span>{formatYen(tax)}</span></div>
      <div className="flex justify-between border-t border-slate-200 pt-1 font-bold text-slate-900"><span>合計</span><span>{formatYen(total)}</span></div>
    </div>
  )
}

function NoteTemplatesBar({ templates, notes, setNotes, onChanged }: {
  templates: DbInvoiceNoteTemplate[]
  notes: string
  setNotes: (notes: string) => void
  onChanged: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [label, setLabel] = useState('')

  const append = (body: string) => {
    setNotes(notes.trim() ? `${notes}\n\n${body}` : body)
  }

  const save = async () => {
    if (!label.trim() || !notes.trim()) return
    await insertInvoiceNoteTemplate({ label: label.trim(), body: notes })
    setLabel('')
    setSaving(false)
    onChanged()
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-slate-400">定型文:</span>
        {templates.map(t => (
          <span key={t.id} className="inline-flex items-center gap-1 rounded-full bg-slate-100 py-1 pl-2.5 pr-1.5 text-xs text-slate-600">
            <button type="button" onClick={() => append(t.body)} className="hover:text-brand-600">{t.label}</button>
            <button
              type="button"
              onClick={async () => { if (confirm(`定型文「${t.label}」を削除しますか？`)) { await deleteInvoiceNoteTemplate(t.id); onChanged() } }}
              className="text-slate-300 hover:text-rose-500"
              aria-label="削除"
            >
              ×
            </button>
          </span>
        ))}
        {!saving && (
          <button type="button" onClick={() => setSaving(true)} className="text-xs font-medium text-brand-600 hover:underline">
            ＋ 現在の内容を定型文として保存
          </button>
        )}
      </div>
      {saving && (
        <div className="flex items-center gap-2">
          <input
            value={label}
            onChange={e => setLabel(e.target.value)}
            placeholder="定型文の名前（例：GMOあおぞら銀行）"
            className="input text-sm"
          />
          <button type="button" onClick={save} className="btn-secondary shrink-0 text-xs">保存</button>
          <button type="button" onClick={() => { setSaving(false); setLabel('') }} className="shrink-0 text-xs text-slate-400 hover:text-slate-600">キャンセル</button>
        </div>
      )}
    </div>
  )
}

function InvoiceForm({ form, setForm, customers, noteTemplates, onNoteTemplatesChanged }: {
  form: FormState
  setForm: (updater: (prev: FormState) => FormState) => void
  customers: DbCustomer[]
  noteTemplates: DbInvoiceNoteTemplate[]
  onNoteTemplatesChanged: () => void
}) {
  const fillFromCustomer = (customer: DbCustomer) => {
    setForm(prev => ({ ...prev, customer_id: customer.id, billing_name: `${customer.company_name}　御中` }))
  }

  return (
    <div className="space-y-4">
      <div>
        <label className="mb-1.5 block text-sm font-medium text-slate-700">書類種別</label>
        <div className="inline-flex rounded-lg border border-slate-200 p-1">
          {DOC_TYPES.map(t => (
            <button
              key={t}
              type="button"
              onClick={() => setForm(prev => ({
                ...prev,
                doc_type: t,
                greeting: prev.greeting === defaultGreeting(prev.doc_type) ? defaultGreeting(t) : prev.greeting,
              }))}
              className={`rounded-md px-4 py-1.5 text-sm font-medium transition-colors ${
                form.doc_type === t ? 'bg-brand-600 text-white' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              {DOC_TYPE_LABELS[t]}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className="mb-1.5 block text-sm font-medium text-slate-700">発行会社</label>
        <div className="inline-flex rounded-lg border border-slate-200 p-1">
          {ISSUERS.map(i => (
            <button
              key={i}
              type="button"
              onClick={() => setForm(prev => ({
                ...prev,
                issuer: i,
                // 備考が標準文のままなら、発行会社の振込口座入りの標準文に差し替える（編集済みは触らない）
                notes: prev.notes === defaultNotes(prev.issuer) ? defaultNotes(i) : prev.notes,
              }))}
              className={`rounded-md px-4 py-1.5 text-sm font-medium transition-colors ${
                form.issuer === i ? 'bg-brand-600 text-white' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              {ISSUER_LABELS[i]}
            </button>
          ))}
        </div>
      </div>

      <CustomerFillPicker customers={customers} onPick={fillFromCustomer} />

      <div>
        <label className="mb-1.5 block text-sm font-medium text-slate-700">請求先</label>
        <input
          value={form.billing_name}
          onChange={e => setForm(prev => ({ ...prev, billing_name: e.target.value }))}
          placeholder="例）多田 真以　様 / 株式会社◯◯　御中"
          className="input"
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="mb-1.5 block text-sm font-medium text-slate-700">発行日</label>
          <input
            type="date" value={form.issue_date}
            onChange={e => setForm(prev => ({ ...prev, issue_date: e.target.value }))}
            className="input"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-slate-700">{DUE_DATE_LABELS[form.doc_type]}</label>
          <input
            type="date" value={form.due_date}
            onChange={e => setForm(prev => ({ ...prev, due_date: e.target.value }))}
            className="input"
          />
        </div>
      </div>

      <div>
        <label className="mb-1.5 block text-sm font-medium text-slate-700">税率（%）</label>
        <input
          type="number" value={form.tax_rate}
          onChange={e => setForm(prev => ({ ...prev, tax_rate: Number(e.target.value) }))}
          className="input w-32"
        />
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <label className="text-sm font-medium text-slate-700">冒頭の挨拶文（定型文）</label>
          <button
            type="button"
            className="text-xs text-brand-600 hover:underline"
            onClick={() => setForm(prev => ({ ...prev, greeting: defaultGreeting(prev.doc_type) }))}
          >
            標準の文面に戻す
          </button>
        </div>
        <textarea
          value={form.greeting}
          onChange={e => setForm(prev => ({ ...prev, greeting: e.target.value }))}
          rows={4}
          className="input"
        />
      </div>

      <ItemsEditor items={form.items} setItems={items => setForm(prev => ({ ...prev, items }))} />

      <TotalsSummary items={form.items} taxRate={form.tax_rate} />

      <div className="space-y-2">
        <label className="block text-sm font-medium text-slate-700">備考（振込先・契約条件など）</label>
        <NoteTemplatesBar
          templates={noteTemplates}
          notes={form.notes}
          setNotes={notes => setForm(prev => ({ ...prev, notes }))}
          onChanged={onNoteTemplatesChanged}
        />
        <textarea
          value={form.notes}
          onChange={e => setForm(prev => ({ ...prev, notes: e.target.value }))}
          rows={6}
          className="input resize-y whitespace-pre-wrap text-sm leading-normal"
        />
      </div>

      <button
        type="button"
        className="text-xs font-medium text-brand-600 hover:underline"
        onClick={() => openInvoiceWindow({ ...formToInput(form), invoice_no: '（自動採番）' }, false)}
      >
        実際の見た目で開く
      </button>
    </div>
  )
}

export default function InvoicesPage() {
  const { role } = useAuth()
  const canDelete = role === 'admin' || role === 'manager'

  const [invoices, setInvoices]           = useState<DbInvoice[]>([])
  const [customers, setCustomers]         = useState<DbCustomer[]>([])
  const [noteTemplates, setNoteTemplates] = useState<DbInvoiceNoteTemplate[]>([])
  const [loading, setLoading]             = useState(true)
  const [error, setError]                 = useState('')

  const [activeType, setActiveType] = useState<InvoiceDocType>('invoice')
  const [{ y, m }, setYm] = useState(jstNow)

  const [addOpen, setAddOpen]   = useState(false)
  const [copySource, setCopySource] = useState<DbInvoice | null>(null)
  const [detail, setDetail]     = useState<DbInvoice | null>(null)
  const [editing, setEditing]   = useState<DbInvoice | null>(null)
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set())
  const [driveMsg, setDriveMsg] = useState('')
  const [driveBusy, setDriveBusy] = useState(false)

  const load = () => {
    Promise.all([fetchInvoices(), fetchCustomers()])
      .then(([i, c]) => { setInvoices(i); setCustomers(c) })
      .catch(() => setError('データの取得に失敗しました'))
      .finally(() => setLoading(false))
  }
  const loadNoteTemplates = () => {
    fetchInvoiceNoteTemplates().then(setNoteTemplates).catch(() => setNoteTemplates([]))
  }
  useEffect(load, [])
  useEffect(loadNoteTemplates, [])

  const shiftMonth = (delta: number) => {
    setYm(prev => {
      const total = (prev.y * 12 + (prev.m - 1)) + delta
      return { y: Math.floor(total / 12), m: (total % 12) + 1 }
    })
  }

  // 月・種別を切り替えたら選択は全件チェックに戻す
  useEffect(() => { setUnchecked(new Set()); setDriveMsg('') }, [activeType, y, m])
  const toggleOne = (id: string) =>
    setUnchecked(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n })

  const downloadZip = async () => {
    setDriveBusy(true)
    let done = 0
    try {
      const { default: JSZip } = await import('jszip')
      const zip = new JSZip()
      for (const inv of selected) {
        setDriveMsg(`PDFを作成中... ${done}/${selected.length}`)
        zip.file(pdfFileName(inv), await invoiceToPdfBase64(inv), { base64: true })
        done++
      }
      const url = URL.createObjectURL(await zip.generateAsync({ type: 'blob' }))
      const a = document.createElement('a')
      a.href = url
      a.download = `${DOC_TYPE_LABELS[activeType]}_${y}年${m}月分.zip`
      a.click()
      URL.revokeObjectURL(url)
      setDriveMsg(`${done}件のPDFをZIPでダウンロードしました`)
    } catch {
      setDriveMsg(`${done}件作成後にエラーが発生しました`)
    } finally {
      setDriveBusy(false)
    }
  }

  const saveMonthToDrive = async () => {
    setDriveBusy(true)
    let done = 0
    const targets = selected
    try {
      for (const inv of targets) {
        setDriveMsg(`Driveに保存中... ${done}/${targets.length}`)
        const res = await fetch('/api/invoices/drive-upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            month: `${y}年${m}月`,
            fileName: pdfFileName(inv),
            pdfBase64: await invoiceToPdfBase64(inv),
          }),
        })
        if (!res.ok) {
          const { error: code } = await res.json().catch(() => ({ error: '' }))
          setDriveMsg(code === 'reauth_required' || code === 'not_connected'
            ? '設定画面でGoogle連携をやり直してください（Driveへの書込み権限が必要です）'
            : `${done}件保存後にエラーが発生しました`)
          return
        }
        done++
      }
      setDriveMsg(`Driveの「Salud 請求書・見積書/${y}年${m}月」に${done}件保存しました`)
    } catch {
      setDriveMsg(`${done}件保存後にエラーが発生しました`)
    } finally {
      setDriveBusy(false)
    }
  }

  const visible = useMemo(
    () => invoices.filter(inv => inv.doc_type === activeType && isInMonth(inv.issue_date, y, m)),
    [invoices, activeType, y, m]
  )
  const selected = useMemo(
    () => visible.filter(inv => !unchecked.has(inv.id)).sort((a, b) => a.invoice_no.localeCompare(b.invoice_no)),
    [visible, unchecked]
  )
  const monthTotal = useMemo(
    () => visible.reduce((sum, inv) => sum + computeTotals(inv.items, inv.tax_rate).total, 0),
    [visible]
  )

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6">
      <PageHeader title="請求書・見積書発行" description="明細を入力して請求書・見積書を作成・プレビュー・印刷/PDF化します">
        <button className="btn-primary text-sm" onClick={() => setAddOpen(true)}>＋ {DOC_TYPE_LABELS[activeType]}を作成</button>
      </PageHeader>

      <NoticeFormCopyCard />

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-slate-200 p-1">
          {DOC_TYPES.map(t => (
            <button
              key={t}
              onClick={() => setActiveType(t)}
              className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors ${
                activeType === t ? 'bg-brand-600 text-white' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              {DOC_TYPE_LABELS[t]}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-slate-200 p-1">
          <button
            onClick={() => shiftMonth(-1)}
            className="rounded-lg px-2 py-1 text-slate-500 transition-colors hover:bg-slate-100"
            aria-label="前の月"
          >
            ‹
          </button>
          <span className="min-w-[6rem] text-center text-sm font-semibold text-slate-800">
            {y}年{m}月
          </span>
          <button
            onClick={() => shiftMonth(1)}
            className="rounded-lg px-2 py-1 text-slate-500 transition-colors hover:bg-slate-100"
            aria-label="次の月"
          >
            ›
          </button>
        </div>
      </div>

      {!loading && visible.length > 0 && (
        <p className="text-xs text-slate-400">
          {y}年{m}月の{DOC_TYPE_LABELS[activeType]} {visible.length}件・合計 {formatYen(monthTotal)}
        </p>
      )}

      {!loading && visible.length > 0 && (
        <div>
          <label className="mr-3 inline-flex items-center gap-1.5 text-xs text-slate-500">
            <input
              type="checkbox"
              checked={selected.length === visible.length}
              onChange={e => setUnchecked(e.target.checked ? new Set() : new Set(visible.map(v => v.id)))}
            />
            すべて選択
          </label>
          <button className="btn-secondary text-sm" disabled={driveBusy || selected.length === 0} onClick={downloadZip}>
            選択した{selected.length}件をPDFでダウンロード（ZIP）
          </button>
          <button className="btn-secondary ml-2 text-sm" disabled={driveBusy || selected.length === 0} onClick={saveMonthToDrive}>
            選択した{selected.length}件をDriveに保存
          </button>
          {driveMsg && <span className="ml-3 text-xs text-slate-500">{driveMsg}</span>}
        </div>
      )}

      <div className="flex flex-col gap-2.5">
        {loading && <p className="p-12 text-center text-sm text-slate-400">読み込み中...</p>}

        {!loading && visible.map(inv => {
          const { total } = computeTotals(inv.items, inv.tax_rate)
          return (
            <div key={inv.id} className="card flex items-start gap-3 p-4 transition-shadow hover:shadow-md">
              <input
                type="checkbox"
                className="mt-1"
                checked={!unchecked.has(inv.id)}
                onChange={() => toggleOne(inv.id)}
                aria-label={`${inv.invoice_no}を選択`}
              />
              <button onClick={() => setDetail(inv)} className="flex min-w-0 flex-1 items-start gap-4 text-left">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-400">{inv.invoice_no}</span>
                  <p className="text-sm font-semibold text-slate-900">{inv.billing_name}</p>
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  発行日 {formatJaDate(inv.issue_date)} ・ 合計 {formatYen(total)}
                  {inv.author ? ` ・ 作成: ${inv.author.full_name}` : ''}
                </p>
              </div>
              </button>
            </div>
          )
        })}

        {!loading && visible.length === 0 && (
          <div className="card p-12 text-center text-sm text-slate-400">
            {y}年{m}月の{DOC_TYPE_LABELS[activeType]}はまだありません。「＋{DOC_TYPE_LABELS[activeType]}を作成」からどうぞ。
          </div>
        )}
      </div>

      {addOpen && (
        <AddModal
          customers={customers}
          noteTemplates={noteTemplates}
          onNoteTemplatesChanged={loadNoteTemplates}
          initialDocType={activeType}
          onClose={() => setAddOpen(false)}
          onSaved={(inv) => { setAddOpen(false); load(); setDetail(inv) }}
        />
      )}

      {copySource && (
        <AddModal
          customers={customers}
          noteTemplates={noteTemplates}
          onNoteTemplatesChanged={loadNoteTemplates}
          initialDocType={copySource.doc_type}
          copyFrom={copySource}
          onClose={() => setCopySource(null)}
          onSaved={(inv) => { setCopySource(null); load(); setDetail(inv) }}
        />
      )}

      {detail && (
        <Modal title={`${DOC_TYPE_LABELS[detail.doc_type]}　${detail.invoice_no}`} open onClose={() => setDetail(null)} size="full">
          <DetailView
            invoice={detail}
            canDelete={canDelete}
            onEdit={() => setEditing(detail)}
            onDuplicate={() => { setCopySource(detail); setDetail(null) }}
            onConvert={() => {
              // 見積書の内容を引き継いで請求書の作成画面を開く（保存するまで何も作られない）
              const name = detail.billing_name.trim()
              setCopySource({
                ...detail,
                doc_type: 'invoice',
                greeting: null,
                billing_name: /(御中|様)$/.test(name) ? name : `${name}　御中`,
              })
              setDetail(null)
            }}
            onDeleted={() => { setDetail(null); load() }}
          />
        </Modal>
      )}

      {editing && (
        <EditModal
          invoice={editing}
          customers={customers}
          noteTemplates={noteTemplates}
          onNoteTemplatesChanged={loadNoteTemplates}
          onClose={() => setEditing(null)}
          onSaved={(inv) => { setEditing(null); setDetail(inv); load() }}
        />
      )}
    </div>
  )
}

function DetailView({ invoice, canDelete, onEdit, onDuplicate, onConvert, onDeleted }: {
  invoice: DbInvoice
  canDelete: boolean
  onEdit: () => void
  onDuplicate: () => void
  onConvert: () => void
  onDeleted: () => void
}) {
  const { subtotal, tax, total } = computeTotals(invoice.items, invoice.tax_rate)
  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-semibold text-slate-900">{invoice.billing_name}</p>
        <p className="text-xs text-slate-400">
          発行日 {formatJaDate(invoice.issue_date)}
          {invoice.due_date ? ` ・ ${DUE_DATE_LABELS[invoice.doc_type]} ${formatJaDate(invoice.due_date)}` : ''}
        </p>
      </div>

      <div className="space-y-1 text-sm">
        {invoice.items.map((it, idx) => (
          <div key={idx} className="flex justify-between border-b border-slate-100 py-1.5">
            <span className="text-slate-600">{it.name}{it.work ? `（${it.work}）` : ''} × {it.quantity}</span>
            <span className="font-medium text-slate-900">{formatYen(it.quantity * it.unit_price)}</span>
          </div>
        ))}
      </div>

      <div className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
        <div className="flex justify-between text-slate-500"><span>小計</span><span>{formatYen(subtotal)}</span></div>
        <div className="flex justify-between text-slate-500"><span>消費税（{invoice.tax_rate}%）</span><span>{formatYen(tax)}</span></div>
        <div className="flex justify-between border-t border-slate-200 pt-1 font-bold text-slate-900"><span>合計</span><span>{formatYen(total)}</span></div>
      </div>

      <textarea readOnly value={invoice.notes} rows={5} className="input resize-y whitespace-pre-wrap text-xs leading-normal" />

      <div className="flex items-center justify-between border-t border-slate-100 pt-4">
        {canDelete ? (
          <button
            onClick={async () => {
              if (!confirm(`この${DOC_TYPE_LABELS[invoice.doc_type]}を削除しますか？`)) return
              await deleteInvoice(invoice.id)
              onDeleted()
            }}
            className="text-sm text-rose-500 hover:text-rose-600"
          >
            削除
          </button>
        ) : <span />}
        <div className="flex flex-wrap justify-end gap-2">
          <button className="btn-secondary text-sm" onClick={onEdit}>編集</button>
          <button className="btn-secondary text-sm" onClick={onDuplicate}>コピーして作成</button>
          {invoice.doc_type === 'estimate' && (
            <button className="btn-secondary text-sm" onClick={onConvert}>請求書にする</button>
          )}
          <button className="btn-secondary text-sm" onClick={() => copyInvoiceToClipboard(invoice)}>テキストをコピー</button>
          <button className="btn-secondary text-sm" onClick={() => openInvoiceWindow(invoice, false)}>プレビュー</button>
          <button className="btn-primary text-sm" onClick={() => openInvoiceWindow(invoice, true)}>印刷 / PDF化</button>
        </div>
      </div>
    </div>
  )
}

function AddModal({ customers, noteTemplates, onNoteTemplatesChanged, initialDocType, copyFrom, onClose, onSaved }: {
  customers: DbCustomer[]
  noteTemplates: DbInvoiceNoteTemplate[]
  onNoteTemplatesChanged: () => void
  initialDocType: InvoiceDocType
  copyFrom?: DbInvoice
  onClose: () => void
  onSaved: (inv: DbInvoice) => void
}) {
  // 複製時は内容を引き継ぎ、発行日は今日(最新)にする。支払期日は古い日付が残らないよう空にする。書類番号は保存時に自動採番。
  const [form, setForm] = useState<FormState>(() => copyFrom ? {
    doc_type: copyFrom.doc_type,
    issuer: copyFrom.issuer ?? 'salud',
    greeting: copyFrom.greeting ?? defaultGreeting(copyFrom.doc_type),
    customer_id: copyFrom.customer_id,
    billing_name: copyFrom.billing_name,
    issue_date: todayIso(),
    due_date: '',
    tax_rate: copyFrom.tax_rate,
    items: copyFrom.items.map(it => ({ ...it })),
    notes: copyFrom.notes,
  } : emptyForm(initialDocType))
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')
  const [picked, setPicked] = useState<ZestasBillingItem[]>([])
  const [markBilled, setMarkBilled] = useState(true)

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!form.billing_name.trim()) { setErr('請求先を入力してください'); return }
    setSaving(true)
    setErr('')
    try {
      const saved = await insertInvoice(formToInput(form))
      if (markBilled) {
        // 取り込んだゼスタス請求項目を、この請求書の発行日で請求済みにする（失敗しても請求書自体は作成済み）
        await Promise.all(picked.map(it => updateZestasBilledDate(it.projectId, it.kind, form.issue_date))).catch(() => {})
      }
      onSaved(saved)
    } catch (e) {
      setErr(saveErrorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title={`${DOC_TYPE_LABELS[form.doc_type]}を作成`} open onClose={onClose} size="full">
      <form onSubmit={handleSubmit} className="space-y-4">
        <ZestasItemPicker
          picked={picked} setPicked={setPicked} markBilled={markBilled} setMarkBilled={setMarkBilled}
          items={form.items} setItems={items => setForm(prev => ({ ...prev, items }))}
          addressedToZestas={form.billing_name.includes('ゼスタス')}
          onAdded={() => setForm(prev => {
            // ゼスタス請求リストの項目は常にゼスタス宛て。顧客管理に「ゼスタス」があればその顧客に紐付ける
            const zestas = customers.find(c => c.company_name.includes('ゼスタス'))
            return { ...prev, customer_id: zestas?.id ?? null, billing_name: `${zestas?.company_name ?? '株式会社ゼスタス'}　御中` }
          })}
        />
        <InvoiceForm
          form={form} setForm={updater => setForm(updater)} customers={customers}
          noteTemplates={noteTemplates} onNoteTemplatesChanged={onNoteTemplatesChanged}
        />
        {err && <p className="text-sm text-rose-600">{err}</p>}
        <div className="sticky bottom-0 -mx-6 flex justify-end gap-2 border-t border-slate-100 bg-white px-6 pb-4 pt-4">
          <button type="button" className="btn-secondary text-sm" onClick={onClose}>キャンセル</button>
          <button type="submit" disabled={saving} className="btn-primary text-sm">{saving ? '保存中...' : `${DOC_TYPE_LABELS[form.doc_type]}を作成する`}</button>
        </div>
      </form>
    </Modal>
  )
}

function EditModal({ invoice, customers, noteTemplates, onNoteTemplatesChanged, onClose, onSaved }: {
  invoice: DbInvoice
  customers: DbCustomer[]
  noteTemplates: DbInvoiceNoteTemplate[]
  onNoteTemplatesChanged: () => void
  onClose: () => void
  onSaved: (inv: DbInvoice) => void
}) {
  const [form, setForm] = useState<FormState>(() => ({
    doc_type: invoice.doc_type,
    issuer: invoice.issuer ?? 'salud',
    greeting: invoice.greeting ?? defaultGreeting(invoice.doc_type),
    customer_id: invoice.customer_id,
    billing_name: invoice.billing_name,
    issue_date: invoice.issue_date,
    due_date: invoice.due_date ?? '',
    tax_rate: invoice.tax_rate,
    items: invoice.items.length ? invoice.items : [emptyItem()],
    notes: invoice.notes,
  }))
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  const save = async () => {
    if (!form.billing_name.trim()) { setErr('請求先を入力してください'); return }
    setSaving(true)
    setErr('')
    try {
      const saved = await updateInvoice(invoice.id, formToInput(form))
      onSaved(saved)
    } catch (e) {
      setErr(saveErrorMessage(e))
      setSaving(false)
    }
  }

  return (
    <Modal title={`${invoice.invoice_no} を編集`} open onClose={onClose} size="full">
      <div className="space-y-4">
        <InvoiceForm
          form={form} setForm={updater => setForm(updater)} customers={customers}
          noteTemplates={noteTemplates} onNoteTemplatesChanged={onNoteTemplatesChanged}
        />
        {err && <p className="text-sm text-rose-600">{err}</p>}
        <div className="sticky bottom-0 -mx-6 flex justify-end gap-2 border-t border-slate-100 bg-white px-6 pb-4 pt-4">
          <button type="button" className="btn-secondary text-sm" onClick={onClose}>キャンセル</button>
          <button type="button" disabled={saving} onClick={save} className="btn-primary text-sm">{saving ? '保存中...' : '保存'}</button>
        </div>
      </div>
    </Modal>
  )
}
