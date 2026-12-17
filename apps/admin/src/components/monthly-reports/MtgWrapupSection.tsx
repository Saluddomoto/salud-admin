'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  fetchMtgWrapup, updateMtgWrapupTasks, fetchProfiles, insertTask,
  type DbMtgWrapup, type DbMtgWrapupTask, type DbProfile,
} from '@/lib/db'

const PRIORITY_LABEL = { high: '高', medium: '中', low: '低' } as const

function List({ title, items, cls }: { title: string; items: string[]; cls: string }) {
  return (
    <div className={`rounded-xl border p-4 ${cls}`}>
      <p className="mb-2 text-sm font-bold">{title}</p>
      {items.length === 0 ? (
        <p className="text-xs opacity-70">該当なし</p>
      ) : (
        <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed">
          {items.map((t, i) => <li key={i}>{t}</li>)}
        </ul>
      )}
    </div>
  )
}

// 月末MTGの議事録と、その月の月報をふまえて、AIが「分析・決定事項・課題・タスク候補」を整理する。
// タスク候補は、担当・期限を確認して、タスク管理に追加できる。
export function MtgWrapupSection({ period, label }: { period: string; label: string }) {
  const [wrapup, setWrapup] = useState<DbMtgWrapup | null>(null)
  const [profiles, setProfiles] = useState<DbProfile[]>([])
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [pasted, setPasted] = useState('')
  const [showPaste, setShowPaste] = useState(false)
  // 追加するタスクの選択・担当・期限（候補の番号ごと）
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [assigneeIds, setAssigneeIds] = useState<Record<number, string>>({})
  const [dueDates, setDueDates] = useState<Record<number, string>>({})
  const [adding, setAdding] = useState(false)
  const [notice, setNotice] = useState('')

  const initTaskForm = useCallback((w: DbMtgWrapup | null, ps: DbProfile[]) => {
    const ids: Record<number, string> = {}
    const dues: Record<number, string> = {}
    ;(w?.tasks ?? []).forEach((t, i) => {
      // AIが選んだ担当者名を、メンバーに対応づける（部分一致）
      const p = t.assignee ? ps.find(x => x.full_name.includes(t.assignee!) || t.assignee!.includes(x.full_name)) : undefined
      ids[i] = p?.id ?? ''
      dues[i] = t.dueDate ?? ''
    })
    setAssigneeIds(ids)
    setDueDates(dues)
    setSelected(new Set((w?.tasks ?? []).map((t, i) => (t.added ? -1 : i)).filter(i => i >= 0)))
  }, [])

  useEffect(() => {
    setLoading(true)
    setNotice('')
    Promise.all([fetchMtgWrapup(period), fetchProfiles()])
      .then(([w, ps]) => {
        const active = ps.filter(p => p.is_active)
        setWrapup(w)
        setProfiles(active)
        initTaskForm(w, active)
      })
      .catch(() => setError('読み込みに失敗しました'))
      .finally(() => setLoading(false))
  }, [period, initTaskForm])

  const run = async () => {
    setRunning(true)
    setError('')
    setNotice('')
    try {
      const res = await fetch('/api/monthly-reports/mtg-wrapup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ period, pastedText: pasted }),
      })
      const data = await res.json()
      if (!res.ok) {
        if (data.sources) setShowPaste(true)
        throw new Error(data.error ?? '整理に失敗しました')
      }
      const w: DbMtgWrapup = {
        period,
        overview: data.overview,
        decisions: data.decisions,
        issues: data.issues,
        tasks: data.tasks,
        sources: data.sources,
        updated_at: data.updatedAt,
      }
      setWrapup(w)
      initTaskForm(w, profiles)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setRunning(false)
    }
  }

  // 選んだ候補（または、1件ごとのボタンで指定した候補）を、タスク管理に追加する
  const addTasks = async (only?: number) => {
    if (!wrapup) return
    const idxs = (only !== undefined ? [only] : [...selected]).filter(i => !wrapup.tasks[i]?.added)
    if (idxs.length === 0) return
    setAdding(true)
    setNotice('')
    try {
      const done = new Set<number>()
      for (const i of idxs) {
        const t = wrapup.tasks[i]!
        await insertTask({
          title: t.title,
          description: [t.note, `（${label}の月末MTGの議事録から）`].filter(Boolean).join('\n'),
          priority: t.priority,
          due_date: dueDates[i] || null,
          project_id: null,
          assigned_user_id: assigneeIds[i] || undefined,
        })
        done.add(i)
      }
      const nextTasks: DbMtgWrapupTask[] = wrapup.tasks.map((t, i) => (done.has(i) ? { ...t, added: true } : t))
      await updateMtgWrapupTasks(period, nextTasks)
      setWrapup({ ...wrapup, tasks: nextTasks })
      setSelected(prev => { const n = new Set(prev); done.forEach(i => n.delete(i)); return n })
      setNotice(done.size === 1
        ? `「${wrapup.tasks[[...done][0]!]!.title.slice(0, 24)}…」を、タスク管理に追加しました`
        : `${done.size}件を、タスク管理に追加しました`)
    } catch (e) {
      setNotice(`追加に失敗しました: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setAdding(false)
    }
  }

  // 不要な候補を一覧から削除する（番号がずれるので、担当・期限・選択も詰め直す）
  const removeTask = async (i: number) => {
    if (!wrapup) return
    const t = wrapup.tasks[i]
    if (!t) return
    if (!confirm(`「${t.title.slice(0, 30)}」をタスク候補から削除しますか？`)) return
    const nextTasks = wrapup.tasks.filter((_, k) => k !== i)
    try {
      await updateMtgWrapupTasks(period, nextTasks)
    } catch (e) {
      setNotice(`削除に失敗しました: ${e instanceof Error ? e.message : String(e)}`)
      return
    }
    const shift = <V,>(rec: Record<number, V>) => {
      const n: Record<number, V> = {}
      Object.entries(rec).forEach(([k, v]) => { const x = Number(k); if (x < i) n[x] = v; else if (x > i) n[x - 1] = v })
      return n
    }
    setAssigneeIds(shift)
    setDueDates(shift)
    setSelected(prev => new Set([...prev].filter(x => x !== i).map(x => (x > i ? x - 1 : x))))
    setWrapup({ ...wrapup, tasks: nextTasks })
    setNotice('候補を削除しました')
  }

  const toggle = (i: number) => setSelected(prev => { const n = new Set(prev); if (n.has(i)) n.delete(i); else n.add(i); return n })
  const pendingCount = (wrapup?.tasks ?? []).filter(t => !t.added).length
  const selectedCount = wrapup ? [...selected].filter(i => !wrapup.tasks[i]?.added).length : 0

  return (
    <div className="card flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-slate-800">月末MTGのあとの整理（AI）</p>
          <p className="text-xs text-slate-400">
            {label}の月末MTGの議事録と、その月の月報をふまえて、分析・決定事項・課題・タスク候補をまとめます。
          </p>
        </div>
        <button className="btn-primary text-sm whitespace-nowrap" onClick={run} disabled={running || loading}>
          {running ? '整理中…（1分ほどかかります）' : wrapup ? '再整理する' : '議事録をふまえて整理する'}
        </button>
      </div>

      <div>
        <button type="button" className="text-xs text-brand-600 hover:underline" onClick={() => setShowPaste(v => !v)}>
          {showPaste ? '▼' : '▶'} 議事録の本文を貼り付ける（リンク先を読めないときに使います）
        </button>
        {showPaste && (
          <textarea
            className="input mt-2 min-h-32 resize-y text-sm"
            placeholder="議事録の本文を貼り付け（登録済みの議事録に、あわせて使います）"
            value={pasted}
            onChange={e => setPasted(e.target.value)}
          />
        )}
      </div>

      {error && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-600">{error}</p>}
      {loading && <p className="text-sm text-slate-400">読み込み中...</p>}
      {!loading && !wrapup && !running && (
        <p className="text-sm text-slate-400">まだ整理していません。「議事録をふまえて整理する」を押してください。</p>
      )}

      {wrapup && (
        <div className="flex flex-col gap-3">
          <p className="text-xs text-slate-400">
            最終整理: {new Date(wrapup.updated_at).toLocaleString('ja-JP')}
            {wrapup.sources.length > 0 && `／ 議事録: ${wrapup.sources.map(s => `${s.title}（${s.status}）`).join('、')}`}
          </p>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <p className="mb-1 text-sm font-bold text-slate-800">分析</p>
            <p className="text-sm leading-relaxed text-slate-700">{wrapup.overview}</p>
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <List title="決定事項" items={wrapup.decisions} cls="border-emerald-200 bg-emerald-50/60 text-emerald-900" />
            <List title="課題" items={wrapup.issues} cls="border-amber-200 bg-amber-50/60 text-amber-900" />
          </div>

          <div className="rounded-xl border border-sky-200 bg-sky-50/40 p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-bold text-sky-900">タスク候補（{wrapup.tasks.length}件）</p>
              <button className="btn-primary text-xs" onClick={() => addTasks()} disabled={adding || selectedCount === 0}>
                {adding ? '追加中…' : `選んだ${selectedCount}件を、タスク管理に追加`}
              </button>
            </div>
            {notice && <p className="mb-2 text-sm text-slate-600">{notice}</p>}
            {wrapup.tasks.length === 0 ? (
              <p className="text-sm text-slate-400">議事録から読み取れるタスクはありませんでした</p>
            ) : (
              <ul className="space-y-2">
                {wrapup.tasks.map((t, i) => (
                  <li key={i} className={`relative rounded-lg border bg-white p-3 ${t.added ? 'opacity-60' : ''}`}>
                    <button
                      type="button"
                      className="absolute right-2 top-2 rounded px-1.5 py-0.5 text-xs text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      title="この候補を削除"
                      onClick={() => removeTask(i)}
                    >
                      🗑 削除
                    </button>
                    <label className="flex items-start gap-2 pr-16">
                      <input
                        type="checkbox"
                        className="mt-1 h-4 w-4 rounded border-slate-300"
                        checked={selected.has(i) && !t.added}
                        disabled={t.added}
                        onChange={() => toggle(i)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="text-sm font-medium text-slate-900">{t.title}</span>
                        <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">優先度 {PRIORITY_LABEL[t.priority]}</span>
                        {t.added && <span className="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] text-emerald-700">追加済み</span>}
                        {t.note && <span className="mt-0.5 block text-xs text-slate-500">{t.note}</span>}
                      </span>
                    </label>
                    {!t.added && (
                      <div className="mt-2 grid grid-cols-1 gap-2 pl-6 sm:grid-cols-[1fr_1fr_auto]">
                        <select
                          className="input h-9 py-0 text-sm"
                          value={assigneeIds[i] ?? ''}
                          onChange={e => setAssigneeIds(prev => ({ ...prev, [i]: e.target.value }))}
                        >
                          <option value="">担当者: 未設定（自分）</option>
                          {profiles.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                        </select>
                        <input
                          type="date"
                          className="input h-9 py-0 text-sm"
                          value={dueDates[i] ?? ''}
                          onChange={e => setDueDates(prev => ({ ...prev, [i]: e.target.value }))}
                        />
                        {/* この1件だけを、すぐタスクカードにする */}
                        <button
                          type="button"
                          className="btn-secondary h-9 whitespace-nowrap text-sm font-semibold"
                          disabled={adding}
                          onClick={() => addTasks(i)}
                        >
                          ＋ タスクにする
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {pendingCount === 0 && wrapup.tasks.length > 0 && (
              <p className="mt-2 text-xs text-slate-400">すべてタスク管理に追加済みです</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
