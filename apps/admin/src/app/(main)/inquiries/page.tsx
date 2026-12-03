'use client'

import { useEffect, useMemo, useState } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { fetchWebInquiries, updateWebInquiryNote, type DbWebInquiry } from '@/lib/db'
import { CHANNEL_LABEL, type InquiryChannel } from '@/lib/inquiry-channel'

const CHANNELS = Object.keys(CHANNEL_LABEL) as InquiryChannel[]
const CHANNEL_BADGE: Record<InquiryChannel, string> = {
  direct: 'bg-slate-100 text-slate-600',
  search: 'bg-emerald-50 text-emerald-700',
  ai: 'bg-violet-50 text-violet-700',
  sns: 'bg-sky-50 text-sky-700',
  ad: 'bg-amber-50 text-amber-700',
  referral: 'bg-brand-50 text-brand-700',
  internal: 'bg-slate-50 text-slate-500',
}

const PERIODS: Array<{ key: string; label: string; days: number | null }> = [
  { key: '30', label: '直近30日', days: 30 },
  { key: '90', label: '直近90日', days: 90 },
  { key: 'all', label: '全期間', days: null },
]

// フォームごとの呼び名（フォームIDは Contact Form 7 のもの）
const FORM_LABEL: Record<number, string> = { 1859: '代理店募集', 1863: 'フィジカルAI', 50: 'お問い合わせ' }
function formLabel(i: DbWebInquiry): string {
  return (i.form_id !== null && FORM_LABEL[i.form_id]) || i.form_title || '不明'
}

function fmt(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
function monthKey(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export default function InquiriesPage() {
  const [rows, setRows] = useState<DbWebInquiry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [period, setPeriod] = useState('90')
  const [formFilter, setFormFilter] = useState<string>('all')
  const [openId, setOpenId] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState('')

  useEffect(() => {
    fetchWebInquiries()
      .then(setRows)
      .catch(e => setError(e instanceof Error ? e.message : '読み込みに失敗しました'))
      .finally(() => setLoading(false))
  }, [])

  const forms = useMemo(() => {
    const m = new Map<string, string>()
    rows.forEach(r => m.set(String(r.form_id ?? 'none'), formLabel(r)))
    return [...m.entries()]
  }, [rows])

  const filtered = useMemo(() => {
    const days = PERIODS.find(p => p.key === period)?.days ?? null
    const since = days ? Date.now() - days * 86400000 : 0
    return rows.filter(r => new Date(r.received_at).getTime() >= since && (formFilter === 'all' || String(r.form_id ?? 'none') === formFilter))
  }, [rows, period, formFilter])

  const byChannel = useMemo(() => {
    const m = new Map<InquiryChannel, number>()
    filtered.forEach(r => m.set(r.channel, (m.get(r.channel) ?? 0) + 1))
    return CHANNELS.map(c => ({ channel: c, n: m.get(c) ?? 0 })).filter(x => x.n > 0).sort((a, b) => b.n - a.n)
  }, [filtered])

  const byMonth = useMemo(() => {
    const m = new Map<string, Map<InquiryChannel, number>>()
    filtered.forEach(r => {
      const k = monthKey(r.received_at)
      const inner = m.get(k) ?? new Map<InquiryChannel, number>()
      inner.set(r.channel, (inner.get(r.channel) ?? 0) + 1)
      m.set(k, inner)
    })
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  }, [filtered])

  async function saveNote(id: string) {
    try {
      await updateWebInquiryNote(id, noteDraft)
      setRows(prev => prev.map(r => (r.id === id ? { ...r, note: noteDraft.trim() || null } : r)))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'メモの保存に失敗しました')
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="問い合わせ・流入" description="サイトのフォームから届いた問い合わせを、どこ経由で来たかと一緒に保存・集計します">
        <select value={period} onChange={e => setPeriod(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm">
          {PERIODS.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
        <select value={formFilter} onChange={e => setFormFilter(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm">
          <option value="all">すべてのフォーム</option>
          {forms.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </PageHeader>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card p-4">
          <p className="text-xs text-slate-500">問い合わせ件数</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{filtered.length}<span className="ml-1 text-sm font-normal text-slate-500">件</span></p>
        </div>
        {byChannel.slice(0, 3).map(x => (
          <div key={x.channel} className="card p-4">
            <p className="text-xs text-slate-500">{CHANNEL_LABEL[x.channel]}</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">{x.n}<span className="ml-1 text-sm font-normal text-slate-500">件</span></p>
          </div>
        ))}
      </div>

      <div className="card overflow-x-auto p-4">
        <h2 className="mb-2 text-sm font-semibold text-slate-700">月ごとの流入元</h2>
        {byMonth.length === 0 ? (
          <p className="text-sm text-slate-500">{loading ? '読み込み中…' : 'この期間の問い合わせはありません'}</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500">
                <th className="py-1 pr-3">月</th>
                {CHANNELS.map(c => <th key={c} className="px-2 py-1">{CHANNEL_LABEL[c]}</th>)}
                <th className="px-2 py-1">合計</th>
              </tr>
            </thead>
            <tbody>
              {byMonth.map(([m, inner]) => (
                <tr key={m} className="border-t border-slate-100">
                  <td className="py-1.5 pr-3 font-medium text-slate-700">{m}</td>
                  {CHANNELS.map(c => <td key={c} className="px-2 py-1.5 text-slate-600">{inner.get(c) ?? '–'}</td>)}
                  <td className="px-2 py-1.5 font-semibold text-slate-900">{[...inner.values()].reduce((a, b) => a + b, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-2 text-xs text-slate-400">「直接・不明」は、ブックマーク・メール・DM・アプリ内リンクなど、参照元が分からないものです。</p>
      </div>

      <div className="card divide-y divide-slate-100">
        {filtered.length === 0 && <p className="p-4 text-sm text-slate-500">{loading ? '読み込み中…' : '問い合わせはありません'}</p>}
        {filtered.map(r => {
          const open = openId === r.id
          return (
            <div key={r.id} className="p-4">
              <button
                type="button"
                className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-left"
                onClick={() => { setOpenId(open ? null : r.id); setNoteDraft(r.note ?? '') }}
              >
                <span className="text-xs text-slate-500">{fmt(r.received_at)}</span>
                <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${CHANNEL_BADGE[r.channel]}`}>{CHANNEL_LABEL[r.channel]}</span>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{formLabel(r)}</span>
                <span className="text-sm font-medium text-slate-900">{r.company_name ?? '(会社名なし)'}</span>
                <span className="text-sm text-slate-500">{r.contact_person}</span>
              </button>
              {open && (
                <div className="mt-3 space-y-2 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
                  {r.business && <p><span className="text-slate-500">取り扱い商材：</span>{r.business}</p>}
                  {r.message && <p className="whitespace-pre-wrap"><span className="text-slate-500">ご相談内容：</span>{r.message}</p>}
                  <p><span className="text-slate-500">連絡先：</span>{[r.email, r.phone].filter(Boolean).join(' / ') || '–'}</p>
                  <div className="border-t border-slate-200 pt-2 text-xs text-slate-600">
                    <p>最初に開いたページ：{r.landing ?? '–'}</p>
                    <p>直前のページ・参照元：{r.referrer ?? '–'}</p>
                    <p>広告・UTM：{r.utm ?? '–'}</p>
                    <p>検索語：{r.search_terms ?? '–'}</p>
                    <p className="whitespace-pre-wrap">閲覧したページ：{r.pages_viewed ?? '–'}</p>
                  </div>
                  <div className="flex gap-2 pt-1">
                    <input
                      value={noteDraft}
                      onChange={e => setNoteDraft(e.target.value)}
                      placeholder="社内メモ（返信状況など）"
                      className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm"
                    />
                    <button type="button" onClick={() => saveNote(r.id)} className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">保存</button>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
