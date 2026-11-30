'use client'

import { useEffect, useMemo, useState } from 'react'
import { getLineAttachmentUrl, downloadLineAttachmentBlob, type DbLineGroupLogMessage } from '@/lib/db'

function jstDate(iso: string): string {
  return new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString().slice(0, 10)
}
function jstLabel(iso: string): string {
  const s = new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString()
  return `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))} ${s.slice(11, 16)}`
}
function formatSize(bytes: number | null): string {
  if (!bytes) return ''
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))}KB` : `${(bytes / 1024 / 1024).toFixed(1)}MB`
}

// 画像はサムネイル、ファイルはアイコンで表示する。
function Thumb({ m }: { m: DbLineGroupLogMessage }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (m.attachment_kind !== 'image' || !m.attachment_path) return
    getLineAttachmentUrl(m.attachment_path).then(setUrl)
  }, [m.attachment_kind, m.attachment_path])

  if (m.attachment_kind === 'image') {
    return url ? (
      // eslint-disable-next-line @next/next/no-img-element
      <a href={url} target="_blank" rel="noopener noreferrer" className="block">
        <img src={url} alt={m.attachment_name ?? '画像'} className="h-28 w-full rounded-lg border border-slate-200 object-cover" />
      </a>
    ) : (
      <div className="flex h-28 w-full items-center justify-center rounded-lg bg-slate-100 text-xs text-slate-400">読み込み中...</div>
    )
  }
  return (
    <div className="flex h-28 w-full items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-4xl">📄</div>
  )
}

// LINEグループに送られた画像・ファイルの一覧。絞り込み・個別ダウンロード・ZIPでまとめてダウンロードができる。
export function FilesTab({ messages, groupName }: { messages: DbLineGroupLogMessage[] | null; groupName: string }) {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<'all' | 'image' | 'file'>('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [zipping, setZipping] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')

  // 保存できた画像・ファイルだけを、新しい順に
  const all = useMemo(
    () => (messages ?? []).filter(m => m.attachment_path).sort((a, b) => (a.received_at < b.received_at ? 1 : -1)),
    [messages],
  )
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return all.filter(m => {
      if (kind !== 'all' && m.attachment_kind !== kind) return false
      const d = jstDate(m.received_at)
      if (from && d < from) return false
      if (to && d > to) return false
      if (q && !(m.attachment_name ?? '').toLowerCase().includes(q) && !(m.sender_name ?? '').toLowerCase().includes(q)) return false
      return true
    })
  }, [all, query, kind, from, to])

  const toggle = (id: string) => setSelected(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const allShownSelected = shown.length > 0 && shown.every(m => selected.has(m.id))
  const selectedItems = all.filter(m => selected.has(m.id))

  const downloadOne = async (m: DbLineGroupLogMessage) => {
    const u = await getLineAttachmentUrl(m.attachment_path!, m.attachment_name ?? undefined)
    if (u) window.location.href = u
    else setError('ダウンロードできませんでした')
  }

  const downloadZip = async () => {
    if (selectedItems.length === 0) return
    setZipping(true)
    setError('')
    try {
      const JSZip = (await import('jszip')).default
      const zip = new JSZip()
      const used = new Set<string>()
      let done = 0
      for (const m of selectedItems) {
        setProgress(`${done + 1} / ${selectedItems.length} 件を取得中…`)
        const blob = await downloadLineAttachmentBlob(m.attachment_path!)
        if (!blob) continue
        // 同じ名前が重なるときは、(2)・(3)を付けて、上書きされないようにする
        const base = m.attachment_name ?? `file_${m.id}`
        let name = base
        for (let n = 2; used.has(name); n++) {
          const dot = base.lastIndexOf('.')
          name = dot > 0 ? `${base.slice(0, dot)}(${n})${base.slice(dot)}` : `${base}(${n})`
        }
        used.add(name)
        zip.file(name, blob)
        done++
      }
      if (done === 0) throw new Error('取得できたファイルがありませんでした')
      setProgress('ZIPを作成中…')
      const out = await zip.generateAsync({ type: 'blob' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(out)
      a.download = `${groupName}_資料_${new Date().toISOString().slice(0, 10)}.zip`
      a.click()
      URL.revokeObjectURL(a.href)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ZIPの作成に失敗しました')
    } finally {
      setZipping(false)
      setProgress('')
    }
  }

  if (messages === null) return <p className="py-6 text-center text-xs text-slate-400">読み込み中...</p>

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-slate-400">
        このグループに送られた画像・ファイルです（保存を始めた2026年11月30日以降の分）。
      </p>

      {/* 絞り込み */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
        <input className="input text-sm" placeholder="ファイル名・送った人で検索" value={query} onChange={e => setQuery(e.target.value)} />
        <select className="input text-sm" value={kind} onChange={e => setKind(e.target.value as 'all' | 'image' | 'file')}>
          <option value="all">画像・ファイル</option>
          <option value="image">画像だけ</option>
          <option value="file">ファイルだけ</option>
        </select>
        <input type="date" className="input text-sm" value={from} onChange={e => setFrom(e.target.value)} aria-label="この日から" />
        <input type="date" className="input text-sm" value={to} onChange={e => setTo(e.target.value)} aria-label="この日まで" />
      </div>

      {all.length === 0 ? (
        <p className="py-8 text-center text-xs text-slate-400">保存された画像・ファイルは、まだありません</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-sm text-slate-600">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-slate-300"
                checked={allShownSelected}
                onChange={e => setSelected(prev => {
                  const n = new Set(prev)
                  shown.forEach(m => (e.target.checked ? n.add(m.id) : n.delete(m.id)))
                  return n
                })}
              />
              表示中をすべて選択（{shown.length}件）
            </label>
            <button type="button" className="btn-primary text-sm" disabled={zipping || selectedItems.length === 0} onClick={downloadZip}>
              {zipping ? progress || '準備中…' : `選んだ${selectedItems.length}件を、まとめてダウンロード（ZIP）`}
            </button>
          </div>
          {error && <p className="text-sm text-rose-600">{error}</p>}

          {shown.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">条件に合う資料がありません</p>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {shown.map(m => (
                <div key={m.id} className={`flex flex-col gap-1.5 rounded-xl border p-2 ${selected.has(m.id) ? 'border-brand-500 bg-brand-50/40' : 'border-slate-100'}`}>
                  <div className="relative">
                    <Thumb m={m} />
                    <input
                      type="checkbox"
                      aria-label="選択"
                      className="absolute top-1.5 left-1.5 h-5 w-5 rounded border-slate-300"
                      checked={selected.has(m.id)}
                      onChange={() => toggle(m.id)}
                    />
                  </div>
                  <p className="truncate text-xs font-medium text-slate-800" title={m.attachment_name ?? ''}>{m.attachment_name}</p>
                  <p className="text-[11px] text-slate-400">
                    {m.sender_name ?? '(不明)'}・{jstLabel(m.received_at)}
                    {m.attachment_size ? `・${formatSize(m.attachment_size)}` : ''}
                  </p>
                  <button type="button" className="btn-secondary h-8 text-xs" onClick={() => downloadOne(m)}>ダウンロード</button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
