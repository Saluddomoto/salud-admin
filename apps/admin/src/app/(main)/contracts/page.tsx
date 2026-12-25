'use client'

import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Modal } from '@/components/Modal'
import { useAuth } from '@/hooks/useAuth'
import {
  fetchContracts, insertContract, updateContract, deleteContract,
  fetchContractTemplates, updateContractTemplate,
  fetchCustomers, fetchPartnerAgencies,
  type DbContract, type DbContractTemplate, type DbCustomer, type DbPartnerAgency,
} from '@/lib/db'
import { AgencyCheck, AgencyFillPicker } from '@/components/contracts/AgencyPanels'
import { kindOfTemplate } from '@/lib/agencyContract'
import { renderContractBody, toReiwa, formatAmount, type ContractField } from '@/lib/contractTemplates'

// テンプレートの差し込み項目ラベルから、顧客登録情報の対応する値を推測する
// （テンプレートごとにトークン名は違うが、ラベルの言葉で「住所」「代表者/契約者」「会社名/名称/氏名」を判定）
function suggestFromCustomer(field: ContractField, customer: DbCustomer): string {
  if (field.label.includes('住所')) return customer.address ?? ''
  if (field.label.includes('契約者') || field.label.includes('代表者')) {
    const primary = customer.customer_contacts.find(c => c.is_primary) ?? customer.customer_contacts[0]
    if (!primary) return ''
    // パートナー契約は役職を「契約区分」側で差し込むので、氏名だけを返す（役職の二重表記を防ぐ）
    if (field.token === '【代表者名】') return primary.name
    return [primary.title, primary.name].filter(Boolean).join('　')
  }
  if (field.label.includes('会社名') || field.label.includes('名称') || field.label.includes('氏名')) return customer.company_name
  return ''
}

function CustomerFillPicker({ customers, onPick }: {
  customers: DbCustomer[]
  onPick: (customer: DbCustomer) => void
}) {
  if (customers.length === 0) return null
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <label className="mb-1.5 block text-xs font-medium text-slate-500">顧客登録情報から入力（会社名・住所・代表者を自動で埋めます）</label>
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

function todayIso(): string {
  return new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// テンプレート本文の「_のみの行」は区切り線として扱い、表示・印刷・コピー時は幅いっぱいの<hr>に変換する
// （プレーンな下線文字だと短く見えてしまうため）
function bodyToHtmlBlocks(body: string): string {
  const lines = body.split('\n')
  const blocks: string[] = []
  let buffer: string[] = []
  // 空行が続いたあとの扱い: 3行以上でブロックを分ける(署名欄が別紙とひと塊になって途中で切れないように)、8行以上は改ページ
  let blankRun = 0
  const flush = () => {
    while (buffer.length && buffer[0]!.trim() === '') buffer.shift()
    while (buffer.length && buffer[buffer.length - 1]!.trim() === '') buffer.pop()
    if (buffer.length === 0) return
    // break-inside:avoid … 署名欄のようなひと塊は、ページの途中で切らず次のページへ送る
    // 長い本文ブロック(約25行超)にavoidを付けると、1ページに収まらず本文ごと次ページへ送られて配置が崩れるため、短い塊(署名欄など)だけに付ける
    const avoid = buffer.length <= 25 ? 'break-inside:avoid;page-break-inside:avoid;' : 'orphans:3;widows:3;'
    blocks.push(`<pre style="margin:0;white-space:pre-wrap;font-family:inherit;${avoid}">${escapeHtml(buffer.join('\n'))}</pre>`)
    buffer = []
  }
  for (const line of lines) {
    if (/^_{3,}$/.test(line.trim())) {
      flush()
      blankRun = 0
      blocks.push('<hr style="border:none;border-top:1px solid #94a3b8;margin:1.25em 0;" />')
      continue
    }
    if (line.trim() === '') {
      blankRun += 1
      buffer.push(line)
      continue
    }
    if (blankRun >= 3) {
      flush()
      if (blankRun >= 8) blocks.push('<div style="break-after:page;page-break-after:always;height:0;"></div>')
    }
    blankRun = 0
    buffer.push(line)
  }
  flush()
  return blocks.join('')
}

// 一覧・詳細に表示する見出し用の値（最初のtext項目）と契約日（date項目）を取り出す
function headline(tpl: DbContractTemplate | undefined, values: Record<string, string>): string {
  const field = tpl?.fields.find(f => f.type === 'text')
  return (field ? values[field.token] : '') || '(無題)'
}
function dateLabel(tpl: DbContractTemplate | undefined, values: Record<string, string>): string {
  const field = tpl?.fields.find(f => f.type === 'date')
  const raw = field ? values[field.token] : ''
  return raw ? toReiwa(raw) : ''
}

// Wordなどリッチテキスト対応先にはHTML(text-align:centerでタイトルを実際に中央寄せ)、
// 非対応の貼り付け先にはプレーンテキストをフォールバックとして両方書き込む
async function copyDocument(title: string, body: string) {
  const html = `<div style="text-align:center;font-weight:bold;font-size:16px;font-family:'Yu Mincho','MS Mincho',serif;margin-bottom:24px;">${escapeHtml(title)}</div><div style="font-family:'Yu Mincho','MS Mincho',serif;font-size:12px;line-height:1.6;">${bodyToHtmlBlocks(body)}</div>`
  const text = `${title}\n\n\n${body}`
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([text], { type: 'text/plain' }),
      }),
    ])
  } catch {
    await navigator.clipboard.writeText(text)
  }
}

// autoPrint=false: プレビューとして表示のみ／true: 印刷ダイアログまで自動で開く
function openDocumentWindow(title: string, body: string, autoPrint: boolean, fileName = title) {
  const w = window.open('', '_blank')
  if (!w) return
  // PDF保存時の既定ファイル名はウィンドウのタイトルになる
  w.document.title = fileName
  const style = w.document.createElement('style')
  style.textContent = `
    @page { size: A4; margin: 18mm 20mm; }
    html, body { width: 100%; }
    body { font-family: "Yu Mincho", "MS Mincho", serif; line-height: 1.5; width: 720px; max-width: 100%; margin: 0 auto; padding: 2rem 0; }
    h1 { text-align: center; font-size: 16px; font-weight: 700; margin: 0 0 1.75rem; }
    pre { white-space: pre-wrap; font-family: inherit; font-size: 12px; }
    @media print { body { padding: 0; } }
  `
  w.document.head.appendChild(style)
  const h1 = w.document.createElement('h1')
  h1.textContent = title
  w.document.body.appendChild(h1)
  const content = w.document.createElement('div')
  content.innerHTML = bodyToHtmlBlocks(body)
  content.querySelectorAll('pre').forEach(p => { p.style.fontSize = '12px' })
  w.document.body.appendChild(content)
  w.focus()
  if (autoPrint) setTimeout(() => w.print(), 300)
}

export default function ContractsPage() {
  const { role } = useAuth()
  const canDelete = role === 'admin' || role === 'manager'
  const canEditTemplate = role === 'admin' || role === 'manager'

  const [contracts, setContracts] = useState<DbContract[]>([])
  const [templates, setTemplates] = useState<DbContractTemplate[]>([])
  const [customers, setCustomers] = useState<DbCustomer[]>([])
  const [agencies,  setAgencies]  = useState<DbPartnerAgency[]>([])
  const [loading,   setLoading]   = useState(true)
  const [error,     setError]     = useState('')

  const [addOpen,      setAddOpen]      = useState(false)
  const [detail,       setDetail]       = useState<DbContract | null>(null)
  const [editValues,   setEditValues]   = useState<DbContract | null>(null)
  const [editTemplate, setEditTemplate] = useState<DbContractTemplate | null>(null)
  const [manageOpen,   setManageOpen]   = useState(false)

  const getTemplate = (key: string) => templates.find(t => t.key === key)

  const load = () => {
    Promise.all([fetchContracts(), fetchContractTemplates(), fetchCustomers()])
      .then(([c, t, cu]) => { setContracts(c); setTemplates(t); setCustomers(cu) })
      .catch(() => setError('データの取得に失敗しました'))
      .finally(() => setLoading(false))
  }
  useEffect(load, [])
  // 回答が取得できなくても、契約書の作成はそのまま使えるようにする
  useEffect(() => { fetchPartnerAgencies().then(setAgencies).catch(() => setAgencies([])) }, [])

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6">
      <PageHeader title="契約書作成" description="テンプレートに相手先の情報を差し込んで契約書を作成します">
        <div className="flex gap-2">
          {canEditTemplate && templates.length > 0 && (
            <button className="btn-secondary text-sm" onClick={() => setManageOpen(true)}>ひな形を編集</button>
          )}
          <button className="btn-primary text-sm" onClick={() => setAddOpen(true)}>+ 契約書を作成</button>
        </div>
      </PageHeader>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
      )}

      <div className="flex flex-col gap-2.5">
        {loading && <p className="p-12 text-center text-sm text-slate-400">読み込み中...</p>}

        {!loading && contracts.map(c => {
          const tpl = getTemplate(c.template_key)
          return (
            <button
              key={c.id}
              onClick={() => setDetail(c)}
              className="card flex items-start gap-4 p-4 text-left transition-shadow hover:shadow-md"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="badge bg-brand-50 text-xs text-brand-700">{tpl?.label ?? c.template_key}</span>
                  <p className="text-sm font-semibold text-slate-900">{headline(tpl, c.values)}</p>
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  {dateLabel(tpl, c.values) && `契約日 ${dateLabel(tpl, c.values)}`}
                  {c.author ? ` · 作成: ${c.author.full_name}` : ''}
                </p>
              </div>
            </button>
          )
        })}

        {!loading && contracts.length === 0 && (
          <div className="card p-12 text-center text-sm text-slate-400">
            契約書はまだ作成されていません。「＋契約書を作成」からどうぞ。
          </div>
        )}
      </div>

      {addOpen && (
        <AddModal
          templates={templates}
          customers={customers}
          agencies={agencies}
          onClose={() => setAddOpen(false)}
          onSaved={(c) => { setAddOpen(false); load(); setDetail(c) }}
        />
      )}

      {detail && (() => {
        const tpl = getTemplate(detail.template_key)
        const docTitle = tpl?.title ?? '契約書'
        // パートナー契約は「パートナー契約合意書_○○様」で保存できるようにする
        const fileName = detail.template_key.startsWith('partner_agreement')
          ? `${docTitle}_${headline(tpl, detail.values)}様`
          : docTitle
        return (
          <Modal title={tpl?.label ?? '契約書'} open onClose={() => setDetail(null)}>
            <div className="space-y-4">
              <p className="text-center text-base font-bold text-slate-900">{docTitle}</p>
              <textarea
                readOnly
                value={detail.body}
                rows={14}
                className="input resize-y whitespace-pre-wrap font-serif text-sm leading-normal"
              />
              {tpl && detail.template_key.startsWith('partner_agreement') && (
                <AgencyCheck agencies={agencies} fields={tpl.fields} values={detail.values} />
              )}
              <div className="flex items-center justify-between border-t border-slate-100 pt-4">
                {canDelete ? (
                  <button
                    onClick={async () => {
                      if (!confirm('この契約書を削除しますか？')) return
                      await deleteContract(detail.id)
                      setDetail(null)
                      load()
                    }}
                    className="text-sm text-rose-500 hover:text-rose-600"
                  >
                    削除
                  </button>
                ) : <span />}
                <div className="flex gap-2">
                  <button
                    className="btn-secondary text-sm"
                    onClick={() => setEditValues(detail)}
                  >
                    入力内容を編集
                  </button>
                  <button
                    className="btn-secondary text-sm"
                    onClick={() => copyDocument(docTitle, detail.body)}
                  >
                    コピー
                  </button>
                  <button
                    className="btn-secondary text-sm"
                    onClick={() => openDocumentWindow(docTitle, detail.body, false, fileName)}
                  >
                    プレビュー
                  </button>
                  <button
                    className="btn-primary text-sm"
                    onClick={() => openDocumentWindow(docTitle, detail.body, true, fileName)}
                  >
                    印刷 / PDF化
                  </button>
                </div>
              </div>
            </div>
          </Modal>
        )
      })()}

      {manageOpen && (
        <Modal title="契約書ひな形を編集" open onClose={() => setManageOpen(false)}>
          <div className="space-y-2">
            {templates.map(t => (
              <button
                key={t.id}
                onClick={() => { setManageOpen(false); setEditTemplate(t) }}
                className="card flex w-full items-center justify-between p-3 text-left text-sm hover:shadow-md"
              >
                <span className="font-medium text-slate-900">{t.label}</span>
                <span className="text-xs text-slate-400">編集 →</span>
              </button>
            ))}
          </div>
        </Modal>
      )}

      {editTemplate && (
        <TemplateEditModal
          template={editTemplate}
          onClose={() => setEditTemplate(null)}
          onSaved={() => { setEditTemplate(null); load() }}
        />
      )}

      {editValues && (
        <EditValuesModal
          contract={editValues}
          template={getTemplate(editValues.template_key)}
          customers={customers}
          onClose={() => setEditValues(null)}
          onSaved={(c) => { setEditValues(null); setDetail(c); load() }}
        />
      )}
    </div>
  )
}

function AddModal({ templates, customers, agencies, onClose, onSaved }: {
  templates: DbContractTemplate[]
  customers: DbCustomer[]
  agencies: DbPartnerAgency[]
  onClose: () => void
  onSaved: (c: DbContract) => void
}) {
  const [templateKey, setTemplateKey] = useState(templates[0]?.key ?? '')
  const [values, setValues]           = useState<Record<string, string>>({})
  const [saving, setSaving]           = useState(false)
  const [err, setErr]                 = useState('')

  const template = useMemo(() => templates.find(t => t.key === templateKey), [templates, templateKey])

  const setField = (token: string, v: string) => setValues(prev => ({ ...prev, [token]: v }))

  const fillFromCustomer = (customer: DbCustomer) => {
    if (!template) return
    setValues(prev => {
      const next = { ...prev }
      for (const f of template.fields) {
        const suggestion = suggestFromCustomer(f, customer)
        if (suggestion) next[f.token] = suggestion
      }
      return next
    })
  }

  // 日付欄は画面上「今日」が初期表示されるが、操作しないと values に入らず、署名欄の日付が空欄で保存されていた。
  // 未入力の日付欄は、表示と同じ今日の日付を値として確定させる。
  const effectiveValues = useMemo(() => {
    const next = { ...values }
    for (const f of template?.fields ?? []) {
      if (f.type === 'date' && !next[f.token]) next[f.token] = todayIso()
    }
    return next
  }, [template, values])

  const preview = useMemo(() => {
    if (!template) return ''
    return renderContractBody(template.body_template, template.fields, effectiveValues)
  }, [template, effectiveValues])

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!template) return
    setSaving(true)
    setErr('')
    try {
      const body = renderContractBody(template.body_template, template.fields, effectiveValues)
      const saved = await insertContract({ template_key: templateKey, values: effectiveValues, body })
      onSaved(saved)
    } catch {
      setErr('保存に失敗しました')
    } finally {
      setSaving(false)
    }
  }

  if (!template) {
    return (
      <Modal title="契約書を作成" open onClose={onClose}>
        <p className="text-sm text-slate-500">利用できるテンプレートがありません。</p>
      </Modal>
    )
  }

  return (
    <Modal title="契約書を作成" open onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium text-slate-700">テンプレート</label>
          <select
            value={templateKey}
            onChange={e => { setTemplateKey(e.target.value); setValues({}) }}
            className="input"
          >
            {templates.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
          <p className="mt-1 text-xs text-slate-400">{template.description}</p>
        </div>

        {templateKey.startsWith('partner_agreement') && (
          <AgencyFillPicker
            key={templateKey}
            agencies={agencies}
            kind={kindOfTemplate(templateKey)}
            fields={template.fields}
            onFill={filled => setValues(prev => ({ ...prev, ...filled }))}
          />
        )}

        <CustomerFillPicker customers={customers} onPick={fillFromCustomer} />

        {template.fields.map(f => (
          <div key={f.token}>
            <label className="mb-1.5 block text-sm font-medium text-slate-700">{f.label}</label>
            {f.type === 'select' ? (
              <select
                value={values[f.token] ?? f.options?.[0]?.label ?? ''}
                onChange={e => setField(f.token, e.target.value)}
                className="input"
              >
                {f.options?.map(o => <option key={o.label} value={o.label}>{o.label}</option>)}
              </select>
            ) : (
              <input
                type={f.type === 'date' ? 'date' : 'text'}
                inputMode={f.type === 'amount' ? 'numeric' : undefined}
                value={values[f.token] ?? (f.type === 'date' ? todayIso() : '')}
                onChange={e => setField(f.token, f.type === 'amount' ? formatAmount(e.target.value) : e.target.value)}
                className="input"
              />
            )}
          </div>
        ))}
        <p className="text-xs text-slate-400">未確定の項目は空欄のまま作成し、あとで「入力内容を編集」から埋められます。</p>

        {preview && (
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="block text-sm font-medium text-slate-700">プレビュー</label>
              <button
                type="button"
                className="text-xs font-medium text-brand-600 hover:underline"
                onClick={() => openDocumentWindow(template.title, preview, false)}
              >
                実際の見た目で開く
              </button>
            </div>
            <p className="mb-1.5 text-center text-sm font-bold text-slate-900">{template.title}</p>
            <textarea readOnly value={preview} rows={10} className="input resize-y whitespace-pre-wrap font-serif text-xs leading-normal" />
          </div>
        )}

        {err && <p className="text-sm text-rose-600">{err}</p>}

        <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
          <button type="button" className="btn-secondary text-sm" onClick={onClose}>キャンセル</button>
          <button type="submit" disabled={saving} className="btn-primary text-sm">{saving ? '保存中...' : '作成する'}</button>
        </div>
      </form>
    </Modal>
  )
}

function EditValuesModal({ contract, template, customers, onClose, onSaved }: {
  contract: DbContract
  template: DbContractTemplate | undefined
  customers: DbCustomer[]
  onClose: () => void
  onSaved: (c: DbContract) => void
}) {
  const [values, setValues] = useState<Record<string, string>>(contract.values)
  const [saving, setSaving] = useState(false)
  const [err, setErr]       = useState('')

  const setField = (token: string, v: string) => setValues(prev => ({ ...prev, [token]: v }))

  const fillFromCustomer = (customer: DbCustomer) => {
    if (!template) return
    setValues(prev => {
      const next = { ...prev }
      for (const f of template.fields) {
        const suggestion = suggestFromCustomer(f, customer)
        if (suggestion) next[f.token] = suggestion
      }
      return next
    })
  }

  const preview = useMemo(() => {
    if (!template) return ''
    return renderContractBody(template.body_template, template.fields, values)
  }, [template, values])

  const save = async () => {
    if (!template) return
    setSaving(true)
    setErr('')
    try {
      const body = renderContractBody(template.body_template, template.fields, values)
      const saved = await updateContract(contract.id, { values, body })
      onSaved(saved)
    } catch {
      setErr('保存に失敗しました')
      setSaving(false)
    }
  }

  if (!template) {
    return (
      <Modal title="入力内容を編集" open onClose={onClose}>
        <p className="text-sm text-slate-500">ひな形が見つかりませんでした。</p>
      </Modal>
    )
  }

  return (
    <Modal title="入力内容を編集" open onClose={onClose}>
      <div className="space-y-4">
        <p className="text-xs text-slate-400">{template.label}</p>

        <CustomerFillPicker customers={customers} onPick={fillFromCustomer} />

        {template.fields.map(f => (
          <div key={f.token}>
            <label className="mb-1.5 block text-sm font-medium text-slate-700">{f.label}</label>
            {f.type === 'select' ? (
              <select
                value={values[f.token] ?? f.options?.[0]?.label ?? ''}
                onChange={e => setField(f.token, e.target.value)}
                className="input"
              >
                {f.options?.map(o => <option key={o.label} value={o.label}>{o.label}</option>)}
              </select>
            ) : (
              <input
                type={f.type === 'date' ? 'date' : 'text'}
                inputMode={f.type === 'amount' ? 'numeric' : undefined}
                value={f.type === 'amount' ? formatAmount(values[f.token] ?? '') : (values[f.token] ?? '')}
                onChange={e => setField(f.token, f.type === 'amount' ? formatAmount(e.target.value) : e.target.value)}
                className="input"
              />
            )}
          </div>
        ))}

        <div>
          <label className="mb-1.5 block text-sm font-medium text-slate-700">プレビュー</label>
          <p className="mb-1.5 text-center text-sm font-bold text-slate-900">{template.title}</p>
          <textarea readOnly value={preview} rows={10} className="input resize-y whitespace-pre-wrap font-serif text-xs leading-normal" />
        </div>

        {err && <p className="text-sm text-rose-600">{err}</p>}

        <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
          <button type="button" className="btn-secondary text-sm" onClick={onClose}>キャンセル</button>
          <button type="button" disabled={saving} onClick={save} className="btn-primary text-sm">{saving ? '保存中...' : '保存'}</button>
        </div>
      </div>
    </Modal>
  )
}

function TemplateEditModal({ template, onClose, onSaved }: {
  template: DbContractTemplate
  onClose: () => void
  onSaved: () => void
}) {
  const [label, setLabel]             = useState(template.label)
  const [description, setDescription] = useState(template.description ?? '')
  const [title, setTitle]             = useState(template.title)
  const [body, setBody]               = useState(template.body_template)
  const [saving, setSaving]           = useState(false)
  const [err, setErr]                 = useState('')

  const save = async () => {
    setSaving(true)
    setErr('')
    try {
      await updateContractTemplate(template.id, {
        label: label.trim(),
        description: description.trim() || null,
        title: title.trim(),
        body_template: body,
      })
      onSaved()
    } catch {
      setErr('保存に失敗しました')
      setSaving(false)
    }
  }

  return (
    <Modal title="契約書ひな形を編集" open onClose={onClose} size="screen">
      <div className="space-y-4">
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          ここで編集した内容は、今後この画面から作成するすべての契約書に反映されます。既に作成済みの契約書は変わりません。
        </p>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-slate-700">テンプレート名（一覧・選択に表示）</label>
          <input value={label} onChange={e => setLabel(e.target.value)} className="input" />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-slate-700">説明</label>
          <input value={description} onChange={e => setDescription(e.target.value)} className="input" />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-slate-700">文書タイトル（画面・印刷で中央寄せ表示）</label>
          <input value={title} onChange={e => setTitle(e.target.value)} className="input" />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-slate-700">本文</label>
          <textarea
            value={body}
            onChange={e => setBody(e.target.value)}
            rows={16}
            className="input h-[calc(100vh-420px)] min-h-[320px] resize-y whitespace-pre-wrap font-mono text-sm leading-relaxed"
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {template.fields.map(f => (
              <button
                key={f.token}
                type="button"
                title={f.label}
                onClick={() => setBody(b => b + f.token)}
                className="badge bg-brand-50 text-xs text-brand-700 hover:bg-brand-100"
              >
                {f.token}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-slate-400">クリックで本文末尾に挿入。作成フォームの入力値に自動置換されます。差し込み項目自体の追加・変更はSQLでの対応が必要です。</p>
        </div>

        {err && <p className="text-sm text-rose-600">{err}</p>}

        <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
          <button type="button" className="btn-secondary text-sm" onClick={onClose}>キャンセル</button>
          <button type="button" disabled={saving} onClick={save} className="btn-primary text-sm">{saving ? '保存中...' : '保存'}</button>
        </div>
      </div>
    </Modal>
  )
}
