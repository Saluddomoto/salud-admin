'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { FilesTab } from '@/components/line-records/FilesTab'
import {
  fetchLineGroups, fetchLineGroupStats, fetchLineGroupMessages, fetchLineGroupSummaries,
  updateLineGroupLink, getLineAttachmentUrl, fetchCustomers, fetchProjects,
  type DbLineGroup, type DbLineGroupLogMessage, type DbLineGroupSummary, type DbCustomer, type DbProject,
} from '@/lib/db'

// 日本時間の日付（YYYY-MM-DD）と時刻（HH:MM）
function jstParts(iso: string): { date: string; time: string } {
  const s = new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString()
  return { date: s.slice(0, 10), time: s.slice(11, 16) }
}
function jstLabel(iso: string): string {
  const { date, time } = jstParts(iso)
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))} ${time}`
}
function dateHeading(date: string): string {
  const d = new Date(`${date}T00:00:00+09:00`)
  const w = ['日', '月', '火', '水', '木', '金', '土'][d.getDay()]
  return `${date.slice(0, 4)}年${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日（${w}）`
}

function formatSize(bytes: number | null): string {
  if (!bytes) return ''
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))}KB` : `${(bytes / 1024 / 1024).toFixed(1)}MB`
}

// 保存した画像（サムネイル表示・クリックで拡大）／ファイル（元の名前でダウンロード）
function Attachment({ m }: { m: DbLineGroupLogMessage }) {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const isImage = m.attachment_kind === 'image'

  // 画像は表示のため、すぐURLを作る。ファイルはクリックされたときに作る
  useEffect(() => {
    if (!isImage || !m.attachment_path) return
    getLineAttachmentUrl(m.attachment_path).then(u => (u ? setUrl(u) : setFailed(true)))
  }, [isImage, m.attachment_path])

  if (!m.attachment_path) return null

  if (isImage) {
    if (failed) return <p className="text-xs text-rose-500">画像を開けませんでした</p>
    return url ? (
      // eslint-disable-next-line @next/next/no-img-element
      <a href={url} target="_blank" rel="noopener noreferrer" className="mt-1 block w-fit">
        <img src={url} alt="LINEで送られた画像" className="max-h-48 max-w-full rounded-lg border border-slate-200 object-contain" />
      </a>
    ) : <p className="mt-1 text-xs text-slate-400">画像を読み込み中...</p>
  }

  const download = async () => {
    const u = await getLineAttachmentUrl(m.attachment_path!, m.attachment_name ?? undefined)
    if (u) window.location.href = u
    else setFailed(true)
  }
  return (
    <div className="mt-1">
      <button type="button" onClick={download}
        className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm text-brand-700 hover:bg-slate-100">
        <span>📄 {m.attachment_name ?? 'ファイル'}</span>
        <span className="text-xs text-slate-400">{formatSize(m.attachment_size)}</span>
      </button>
      {failed && <p className="text-xs text-rose-500">ファイルを開けませんでした</p>}
    </div>
  )
}

function BulletBlock({ title, items, cls }: { title: string; items: string[]; cls: string }) {
  if (items.length === 0) return null
  return (
    <div className={`rounded-xl border p-3 ${cls}`}>
      <p className="mb-1 text-xs font-bold">{title}</p>
      <ul className="list-disc space-y-0.5 pl-4 text-sm leading-relaxed">
        {items.map((t, i) => <li key={i}>{t}</li>)}
      </ul>
    </div>
  )
}

export default function LineRecordsPage() {
  const [groups, setGroups] = useState<DbLineGroup[]>([])
  const [stats, setStats] = useState<Record<string, { count: number; last: string | null }>>({})
  const [customers, setCustomers] = useState<DbCustomer[]>([])
  const [projects, setProjects] = useState<DbProject[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [error, setError] = useState('')

  const loadGroups = useCallback(async () => {
    try {
      const g = await fetchLineGroups()
      setGroups(g)
      setStats(await fetchLineGroupStats(g.map(x => x.line_group_id)))
    } catch {
      setError('LINEグループの取得に失敗しました')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadGroups()
    fetchCustomers().then(setCustomers).catch(() => {})
    fetchProjects().then(setProjects).catch(() => {})
  }, [loadGroups])

  // 発言のあるグループを上に、最新の発言が新しい順に並べる
  const sorted = useMemo(() => [...groups].sort((a, b) => {
    const la = stats[a.line_group_id]?.last ?? ''
    const lb = stats[b.line_group_id]?.last ?? ''
    return lb.localeCompare(la)
  }), [groups, stats])

  const selected = groups.find(g => g.id === selectedId) ?? null

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6">
      <PageHeader
        title="LINE記録（スコアマン）"
        description="お客様とのLINEグループのやりとりを、グループごとに記録・確認します。要約は、必要なときにボタンで作成します。"
      />
      {error && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-600">{error}</p>}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[320px_1fr]">
        {/* グループ一覧 */}
        <div className="flex flex-col gap-2">
          {loading && <p className="py-6 text-center text-xs text-slate-400">読み込み中...</p>}
          {!loading && sorted.length === 0 && (
            <p className="card p-4 text-center text-xs text-slate-400">LINEグループはまだ記録されていません</p>
          )}
          {sorted.map(g => {
            const st = stats[g.line_group_id]
            const active = g.id === selectedId
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => setSelectedId(g.id)}
                className={`card flex flex-col gap-1 p-3 text-left transition-colors ${active ? 'ring-2 ring-brand-500' : 'hover:bg-slate-50'}`}
              >
                <span className="text-sm font-semibold text-slate-900">{g.group_name ?? '(名称不明のグループ)'}</span>
                <span className="text-xs text-slate-500">
                  {g.customers?.company_name ? `顧客: ${g.customers.company_name}` : '顧客: 未設定'}
                </span>
                <span className="text-xs text-slate-400">
                  発言 {st?.count ?? 0}件{st?.last ? `・最新 ${jstLabel(st.last)}` : ''}
                </span>
              </button>
            )
          })}
        </div>

        {/* 選んだグループの詳細 */}
        <div className="min-w-0">
          {selected ? (
            <GroupDetail
              key={selected.id}
              group={selected}
              customers={customers}
              projects={projects}
              onLinked={loadGroups}
            />
          ) : (
            <div className="card p-10 text-center text-sm text-slate-400">左のリストから、グループを選んでください</div>
          )}
        </div>
      </div>
    </div>
  )
}

function GroupDetail({ group, customers, projects, onLinked }: {
  group: DbLineGroup
  customers: DbCustomer[]
  projects: DbProject[]
  onLinked: () => void
}) {
  // グループを選んだら、まず会話の履歴（会話ログ）を表示する。要約は、もう一方のタブ
  const [tab, setTab] = useState<'summary' | 'log' | 'files'>('log')
  const [messages, setMessages] = useState<DbLineGroupLogMessage[] | null>(null)
  const [summaries, setSummaries] = useState<DbLineGroupSummary[] | null>(null)
  const [query, setQuery] = useState('')
  const [summarizing, setSummarizing] = useState(false)
  const [notice, setNotice] = useState('')
  const [customerId, setCustomerId] = useState(group.customer_id ?? '')
  const [projectId, setProjectId] = useState(group.project_id ?? '')
  const [linkError, setLinkError] = useState('')

  const load = useCallback(() => {
    fetchLineGroupMessages(group.line_group_id).then(setMessages).catch(() => setMessages([]))
    fetchLineGroupSummaries(group.line_group_id).then(setSummaries).catch(() => setSummaries([]))
  }, [group.line_group_id])
  useEffect(load, [load])

  const saveLink = async (nextCustomer: string, nextProject: string) => {
    setLinkError('')
    try {
      await updateLineGroupLink(group.id, { customer_id: nextCustomer || null, project_id: nextProject || null })
      onLinked()
    } catch (e) {
      setLinkError(e instanceof Error ? e.message : '紐付けの保存に失敗しました')
    }
  }

  // 前回の要約より後の発言数（要約ボタンの目安）
  const newCount = useMemo(() => {
    if (!messages) return 0
    const last = summaries?.[0]?.period_to
    return last ? messages.filter(m => m.received_at > last).length : messages.length
  }, [messages, summaries])

  const summarize = async () => {
    setSummarizing(true)
    setNotice('')
    try {
      const res = await fetch('/api/line-groups/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lineGroupId: group.line_group_id }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? '要約に失敗しました')
      setNotice(`${json.messageCount}件の発言を要約しました`)
      load()
    } catch (e) {
      setNotice(e instanceof Error ? e.message : '要約に失敗しました')
    } finally {
      setSummarizing(false)
    }
  }

  const customerProjects = projects.filter(p => !customerId || p.customer_id === customerId)

  // 会話ログ: 検索で絞り込み、日付ごとにまとめる
  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = (messages ?? []).filter(m =>
      !q || m.body.toLowerCase().includes(q) || (m.sender_name ?? '').toLowerCase().includes(q))
    const byDate = new Map<string, DbLineGroupLogMessage[]>()
    for (const m of filtered) {
      const d = jstParts(m.received_at).date
      byDate.set(d, [...(byDate.get(d) ?? []), m])
    }
    return { dates: [...byDate.keys()], byDate, total: filtered.length }
  }, [messages, query])

  return (
    <div className="card flex flex-col gap-4 p-4 sm:p-5">
      <div>
        <h2 className="text-base font-bold text-slate-900">{group.group_name ?? '(名称不明のグループ)'}</h2>
        <p className="text-xs text-slate-400">発言 {messages?.length ?? '…'}件</p>
      </div>

      {/* 顧客・案件の紐付け */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">顧客</label>
          <select
            className="input text-sm"
            value={customerId}
            onChange={e => { setCustomerId(e.target.value); setProjectId(''); saveLink(e.target.value, '') }}
          >
            <option value="">未設定</option>
            {customers.map(c => <option key={c.id} value={c.id}>{c.company_name}</option>)}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">案件（任意）</label>
          <select
            className="input text-sm"
            value={projectId}
            onChange={e => { setProjectId(e.target.value); saveLink(customerId, e.target.value) }}
          >
            <option value="">未設定</option>
            {customerProjects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </div>
      </div>
      {linkError && <p className="text-xs text-rose-600">{linkError}</p>}

      <div className="inline-flex w-fit rounded-lg border border-slate-200 p-1">
        {([['log', '会話ログ（履歴）'], ['files', `資料（${(messages ?? []).filter(m => m.attachment_path).length}）`], ['summary', '要約']] as const).map(([key, label]) => (
          <button key={key} type="button" onClick={() => setTab(key)}
            className={`rounded-md px-4 py-1 text-sm font-medium transition-colors ${tab === key ? 'bg-brand-600 text-white' : 'text-slate-500 hover:text-slate-700'}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'summary' && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn-primary text-sm" disabled={summarizing || newCount === 0} onClick={summarize}>
              {summarizing ? '要約中…（1分ほどかかることがあります）' : '要約する'}
            </button>
            <span className="text-xs text-slate-500">前回の要約より後の新しい発言: {newCount}件</span>
          </div>
          {notice && <p className="text-sm text-slate-600">{notice}</p>}

          {summaries === null && <p className="py-6 text-center text-xs text-slate-400">読み込み中...</p>}
          {summaries?.length === 0 && (
            <p className="py-6 text-center text-xs text-slate-400">要約はまだありません。「要約する」を押すと、これまでのやりとりをまとめます。</p>
          )}
          {summaries?.map(s => (
            <div key={s.id} className="flex flex-col gap-2 rounded-xl border border-slate-100 p-3">
              <p className="text-xs text-slate-400">
                {s.period_from ? jstLabel(s.period_from) : '—'} 〜 {jstLabel(s.period_to)}（発言 {s.message_count}件）
              </p>
              <p className="text-sm leading-relaxed text-slate-800">{s.overview}</p>
              <BulletBlock title="決まったこと" items={s.decisions} cls="border-emerald-200 bg-emerald-50/60 text-emerald-900" />
              <BulletBlock title="先方の要望・質問・懸念" items={s.client_requests} cls="border-amber-200 bg-amber-50/60 text-amber-900" />
              <BulletBlock title="宿題・次のアクション" items={s.todos} cls="border-sky-200 bg-sky-50/60 text-sky-900" />
            </div>
          ))}
        </div>
      )}

      {tab === 'files' && <FilesTab messages={messages} groupName={group.group_name ?? 'LINEグループ'} />}

      {tab === 'log' && (
        <div className="flex flex-col gap-3">
          <input
            className="input text-sm"
            placeholder="発言・発言者で検索"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
          {messages === null && <p className="py-6 text-center text-xs text-slate-400">読み込み中...</p>}
          {messages && grouped.total === 0 && (
            <p className="py-6 text-center text-xs text-slate-400">{query ? '該当する発言がありません' : '発言はまだありません'}</p>
          )}
          <div className="max-h-[70vh] overflow-y-auto rounded-xl border border-slate-100 bg-slate-50/50 p-3">
            {grouped.dates.map(date => (
              <div key={date} className="mb-4 last:mb-0">
                <p className="sticky top-0 mb-2 w-fit rounded-full bg-slate-200 px-3 py-0.5 text-xs font-medium text-slate-600">
                  {dateHeading(date)}
                </p>
                <div className="flex flex-col gap-1.5">
                  {grouped.byDate.get(date)!.map(m => (
                    <div key={m.id} className="rounded-lg bg-white px-3 py-2 shadow-sm">
                      <div className="flex items-baseline justify-between gap-2 text-xs text-slate-400">
                        <span className="font-semibold text-slate-600">{m.sender_name ?? '(不明)'}</span>
                        <span>{jstParts(m.received_at).time}</span>
                      </div>
                      {m.attachment_path ? <Attachment m={m} /> : (
                        <p className="whitespace-pre-wrap break-words text-sm text-slate-800">{m.body}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
