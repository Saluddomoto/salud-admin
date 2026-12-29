// Google カレンダー連携（サーバー専用）
// 各メンバーが選んだ1つのカレンダーだけを読み取り、events テーブルへ同期する。
// プライバシー方針: 選択されたカレンダー以外は読まない。
import { createAdminClient } from '@/lib/supabase-admin'
import { isPrivateEventTitle } from '@/lib/privateEvents'

// Google への通信は、結果を保存しない（使い回さない）。Next.js 14 は、通信結果を自動で保存するため、
// cron経由では、トークン発行の結果が使い回され、期限切れのトークンで 401 になっていた。
const gfetch = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
  fetch(input, { ...init, cache: 'no-store' })

const TOKEN_URL  = 'https://oauth2.googleapis.com/token'
const CAL_API    = 'https://www.googleapis.com/calendar/v3'
const DRIVE_API  = 'https://www.googleapis.com/drive/v3'
const SYNC_INTERVAL_MS = 10 * 60_000 // 同一接続の再同期は10分に1回まで

export function googleRedirectUri(): string {
  return process.env.GOOGLE_REDIRECT_URI
    || `${process.env.NEXT_PUBLIC_APP_URL}/api/google/callback`
}

export function googleAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id:     process.env.GOOGLE_CLIENT_ID!,
    redirect_uri:  googleRedirectUri(),
    response_type: 'code',
    scope:         'https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file',
    access_type:   'offline',
    prompt:        'consent',
    state,
  })
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`
}

export async function exchangeCode(code: string): Promise<{ refresh_token?: string }> {
  const res = await gfetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id:     process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri:  googleRedirectUri(),
      grant_type:    'authorization_code',
    }),
  })
  if (!res.ok) throw new Error(`Google token exchange failed: ${res.status} ${await res.text()}`)
  return res.json()
}

async function accessTokenFor(refreshToken: string): Promise<string> {
  const res = await gfetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id:     process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      grant_type:    'refresh_token',
    }),
  })
  if (!res.ok) throw new Error(`Google token refresh failed: ${res.status}`)
  return (await res.json()).access_token as string
}

export async function listCalendars(refreshToken: string): Promise<{ id: string; summary: string; primary?: boolean }[]> {
  const token = await accessTokenFor(refreshToken)
  const res = await gfetch(`${CAL_API}/users/me/calendarList?minAccessRole=reader`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error(`calendarList failed: ${res.status}`)
  const json = await res.json()
  return (json.items ?? []).map((c: { id: string; summary: string; primary?: boolean }) =>
    ({ id: c.id, summary: c.summary, primary: c.primary }))
}

type GoogleEvent = {
  id: string
  status: string
  summary?: string
  start?: { dateTime?: string; date?: string }
  end?:   { dateTime?: string; date?: string }
  creator?: { email?: string; displayName?: string }
}

// UTCエポックms → JST の日付・時刻文字列
function toJst(ms: number): { date: string; time: string } {
  const iso = new Date(ms + 9 * 3600_000).toISOString()
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) }
}

/** 接続済みメンバー全員のカレンダーを events へ同期する */
export async function syncGoogleCalendars(opts: { force?: boolean } = {}): Promise<{ synced: number; skipped: number; errors: string[] }> {
  const admin = createAdminClient()
  const { data: conns } = await admin
    .from('google_calendar_connections')
    .select('user_id, refresh_token, calendar_id, last_synced_at')
    .not('calendar_id', 'is', null)

  // 予定の実際の作成者をメールアドレスで突き止めるためのマップ。
  // 共有カレンダー（例: 社内用）は1人しか接続していなくても、他メンバーが
  // 自分のGoogleアカウントでその予定を作成していれば creator.email で判別できる。
  // is_active な profiles のみを対象にする（テスト用ダミーアカウント等の
  // 非アクティブなプロフィールに紐付いてしまわないようにするため）。
  const [{ data: authUsers }, { data: activeProfiles }] = await Promise.all([
    admin.auth.admin.listUsers(),
    admin.from('profiles').select('id').eq('is_active', true),
  ])
  const activeProfileIds = new Set((activeProfiles ?? []).map(p => p.id))
  const emailToProfileId = new Map(
    (authUsers?.users ?? [])
      .filter(u => u.email && activeProfileIds.has(u.id))
      .map(u => [u.email!.toLowerCase(), u.id] as const),
  )

  let synced = 0, skipped = 0
  const errors: string[] = [] // 接続ごとの失敗理由（定期実行の応答に残して、原因を追えるようにする）
  const now = Date.now()

  for (const conn of conns ?? []) {
    if (!opts.force && conn.last_synced_at
        && now - new Date(conn.last_synced_at).getTime() < SYNC_INTERVAL_MS) {
      skipped++
      continue
    }
    try {
      const token = await accessTokenFor(conn.refresh_token)
      const params = new URLSearchParams({
        timeMin: new Date(now - 7 * 86_400_000).toISOString(),
        timeMax: new Date(now + 250 * 86_400_000).toISOString(), // ターム表示（4か月）の次の期まで
        singleEvents: 'true',
        showDeleted: 'true',
        maxResults: '2500',
      })
      const res = await gfetch(
        `${CAL_API}/calendars/${encodeURIComponent(conn.calendar_id!)}/events?${params}`,
        { headers: { Authorization: `Bearer ${token}` } },
      )
      if (!res.ok) throw new Error(`events.list failed: ${res.status} ${(await res.text()).replace(/\s+/g, ' ').slice(0, 240)}`)
      const items = ((await res.json()).items ?? []) as GoogleEvent[]

      const rows = []
      const cancelled: string[] = []
      for (const ev of items) {
        const gid = `${conn.user_id}:${ev.id}`
        if (ev.status === 'cancelled') { cancelled.push(gid); continue }
        // 私用の予定は取り込まない（取り込み済みなら消す。Google側は変えない）
        if (isPrivateEventTitle(ev.summary ?? '')) { cancelled.push(gid); continue }
        let event_date: string, start_time: string, end_time: string
        if (ev.start?.dateTime) {
          const s = toJst(Date.parse(ev.start.dateTime))
          const e = toJst(Date.parse(ev.end?.dateTime ?? ev.start.dateTime))
          event_date = s.date; start_time = s.time; end_time = e.time
        } else if (ev.start?.date) {
          event_date = ev.start.date; start_time = '00:00'; end_time = '23:59' // 終日
        } else continue
        const title = ev.summary || '（無題）'
        // タイトルに「商談/営業」が含まれれば商談(sales)、それ以外は打ち合わせ(meeting)として扱う
        const category = /商談|営業/.test(title) ? 'sales' : 'meeting'
        // 予定の実作成者（Googleカレンダー上のcreator）が判明すればその人に、
        // 不明・社外ゲスト等の場合のみカレンダー接続者（conn.user_id）にフォールバック
        const creatorEmail = ev.creator?.email?.toLowerCase()
        const ownerId = (creatorEmail && emailToProfileId.get(creatorEmail)) || conn.user_id
        rows.push({
          google_event_id:  gid,
          title,
          event_date, start_time, end_time,
          category,
          assigned_user_id: ownerId,
          created_by:       ownerId,
          notes:            'Google カレンダーから同期',
        })
      }

      if (rows.length) {
        const { error } = await admin.from('events').upsert(rows, { onConflict: 'google_event_id' })
        if (error) throw error
      }
      if (cancelled.length) {
        await admin.from('events').delete().in('google_event_id', cancelled)
      }
      await admin.from('google_calendar_connections')
        .update({ last_synced_at: new Date().toISOString() })
        .eq('user_id', conn.user_id)
      synced++
    } catch (e) {
      console.error(`google sync failed for user ${conn.user_id}`, e)
      errors.push(e instanceof Error ? e.message : String(e))
    }
  }
  return { synced, skipped, errors }
}

// ---- 予定の変更・削除を Google カレンダーへ反映する ----

/** 画面にそのまま出してよいエラー */
export class CalendarWriteError extends Error {}

type GoogleEventDetail = GoogleEvent & { attendees?: { self?: boolean; resource?: boolean }[] }

/** google_event_id（`接続者ID:GoogleのイベントID`）から、書き込み先とイベント本体を取り出す */
async function openGoogleEvent(googleEventId: string) {
  const i = googleEventId.indexOf(':')
  const userId = googleEventId.slice(0, i)
  const eventId = googleEventId.slice(i + 1)
  const { data: conn } = await createAdminClient()
    .from('google_calendar_connections')
    .select('refresh_token, calendar_id').eq('user_id', userId).maybeSingle()
  if (!conn?.calendar_id) throw new CalendarWriteError('この予定のGoogleカレンダーは連携されていません')

  const token = await accessTokenFor(conn.refresh_token)
  const url = `${CAL_API}/calendars/${encodeURIComponent(conn.calendar_id)}/events/${encodeURIComponent(eventId)}`
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const res = await gfetch(url, { headers })
  if (res.status === 404 || res.status === 410) return { url, headers, event: null }
  if (!res.ok) await throwCalendarError(res)
  const event = (await res.json()) as GoogleEventDetail
  if (event.status === 'cancelled') return { url, headers, event: null }

  // 招待客のいる予定は、相手への連絡が必要になるためここでは触らない
  if (event.attendees?.some(a => !a.self && !a.resource)) {
    throw new CalendarWriteError('招待客がいる予定は、Googleカレンダーや予約ツールで変更してください')
  }
  return { url, headers, event }
}

async function throwCalendarError(res: Response): Promise<never> {
  const body = await res.text()
  console.error('google calendar write failed', res.status, body.slice(0, 300))
  if (res.status === 403) {
    throw new CalendarWriteError('Googleカレンダーを変更する許可がありません。カレンダーの持ち主が「設定 → 連携サービス」でGoogleを接続し直してください')
  }
  throw new CalendarWriteError(`Googleカレンダーへの反映に失敗しました（${res.status}）`)
}

export async function updateGoogleEvent(
  googleEventId: string,
  input: { title: string; event_date: string; start_time: string; end_time: string },
): Promise<void> {
  const { url, headers, event } = await openGoogleEvent(googleEventId)
  if (!event) throw new CalendarWriteError('この予定はGoogleカレンダーで削除されています')

  // 複数日にまたがる予定は、この画面では開始日しか分からないため変更しない
  const multiDay = event.start?.date
    ? Date.parse(event.end?.date ?? event.start.date) - Date.parse(event.start.date) > 86_400_000
    : toJst(Date.parse(event.start!.dateTime!)).date !== toJst(Date.parse(event.end!.dateTime!)).date
  if (multiDay) throw new CalendarWriteError('複数日にまたがる予定は、Googleカレンダーで変更してください')

  const allDay = input.start_time.startsWith('00:00') && input.end_time.startsWith('23:59')
  const nextDay = new Date(Date.parse(`${input.event_date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  const at = (time: string) => ({ dateTime: `${input.event_date}T${time.slice(0, 5)}:00+09:00`, timeZone: 'Asia/Tokyo', date: null })

  const res = await gfetch(`${url}?sendUpdates=none`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({
      summary: input.title,
      start: allDay ? { date: input.event_date, dateTime: null, timeZone: null } : at(input.start_time),
      end:   allDay ? { date: nextDay, dateTime: null, timeZone: null } : at(input.end_time),
    }),
  })
  if (!res.ok) await throwCalendarError(res)
}

export async function deleteGoogleEvent(googleEventId: string): Promise<void> {
  const { url, headers, event } = await openGoogleEvent(googleEventId)
  if (!event) return // すでに削除されている
  const res = await gfetch(`${url}?sendUpdates=none`, { method: 'DELETE', headers })
  if (!res.ok && res.status !== 410) await throwCalendarError(res)
}

type DriveFile = { id: string; name: string; createdTime?: string }

// 「Meet Recordings」フォルダ（Google Meet の Gemini メモが自動保存される、
// 各ユーザーのマイドライブ直下にある既定フォルダ）を検索して ID を返す
async function findMeetRecordingsFolderId(token: string): Promise<string | null> {
  const q = "name = 'Meet Recordings' and mimeType = 'application/vnd.google-apps.folder' and trashed = false"
  const res = await gfetch(`${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error(`drive folder search failed: ${res.status} ${await res.text()}`)
  const json = await res.json()
  return json.files?.[0]?.id ?? null
}

async function exportDocText(fileId: string, token: string): Promise<string> {
  const res = await gfetch(`${DRIVE_API}/files/${fileId}/export?mimeType=text/plain`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error(`drive export failed: ${res.status} ${await res.text()}`)
  return res.text()
}

/**
 * 接続済みメンバーの「Meet Recordings」フォルダを見て、新しい Google Meet 議事録
 * (Gemini が自動生成する Google ドキュメント)を meeting_notes に取り込む。
 * Docs のタブ機能（メモ/文字起こし）のうち、既定表示される先頭タブ(メモ=要約)のみ取り込む。
 */
export async function syncGoogleMeetMinutes(opts: { force?: boolean } = {}): Promise<{ processed: number; checked: number; errors: string[] }> {
  const admin = createAdminClient()
  const { data: conns } = await admin
    .from('google_calendar_connections')
    .select('user_id, refresh_token, drive_meet_folder_id, drive_last_synced_at')

  let processed = 0, checked = 0
  const errors: string[] = []
  const now = Date.now()

  for (const conn of conns ?? []) {
    if (!opts.force && conn.drive_last_synced_at
        && now - new Date(conn.drive_last_synced_at).getTime() < SYNC_INTERVAL_MS) {
      continue
    }
    try {
      const token = await accessTokenFor(conn.refresh_token)

      let folderId = conn.drive_meet_folder_id
      if (!folderId) {
        folderId = await findMeetRecordingsFolderId(token)
        if (!folderId) {
          errors.push(`${conn.user_id}: Meet Recordings フォルダが見つかりません`)
          continue
        }
        await admin.from('google_calendar_connections')
          .update({ drive_meet_folder_id: folderId })
          .eq('user_id', conn.user_id)
      }

      const q = `'${folderId}' in parents and mimeType = 'application/vnd.google-apps.document' and trashed = false`
      const params = new URLSearchParams({
        q,
        fields: 'files(id,name,createdTime)',
        orderBy: 'createdTime desc',
        pageSize: '25',
      })
      const res = await gfetch(`${DRIVE_API}/files?${params}`, { headers: { Authorization: `Bearer ${token}` } })
      if (!res.ok) throw new Error(`drive files.list failed: ${res.status} ${(await res.text()).replace(/\s+/g, ' ').slice(0, 240)}`)
      const files = ((await res.json()).files ?? []) as DriveFile[]
      checked += files.length

      for (const f of files) {
        const summary = await exportDocText(f.id, token).catch(e => {
          console.error(`drive export failed for ${f.id}`, e); return null
        })
        if (summary == null) continue

        const { error } = await admin.from('meeting_notes')
          .upsert({
            drive_file_id: f.id,
            title:         f.name,
            meeting_date:  f.createdTime ?? null,
            summary,
            source:        'google_meet',
            created_by:    conn.user_id,
            updated_at:    new Date().toISOString(),
          }, { onConflict: 'drive_file_id' })
        if (error) {
          console.error('meeting_notes upsert failed', error)
          errors.push(`${f.name}: ${error.message}`)
          continue
        }
        processed++
      }

      await admin.from('google_calendar_connections')
        .update({ drive_last_synced_at: new Date().toISOString() })
        .eq('user_id', conn.user_id)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      console.error(`drive minutes sync failed for user ${conn.user_id}`, e)
      errors.push(msg)
    }
  }
  return { processed, checked, errors }
}


// ---- Drive 書き込み（請求書PDFの格納）----
// drive.file スコープは「このアプリが作成したファイル/フォルダ」だけを扱える。
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3'

function escapeDriveQuery(v: string): string {
  return v.replaceAll('\\', '\\\\').replaceAll("'", "\\'")
}

async function findOrCreateFolder(name: string, parentId: string | null, token: string): Promise<string> {
  const esc = escapeDriveQuery(name)
  let q = `name = '${esc}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  q += parentId ? ` and '${parentId}' in parents` : " and 'root' in parents"
  const res = await gfetch(`${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error(`drive folder search failed: ${res.status} ${await res.text()}`)
  const found = (await res.json()).files?.[0]?.id as string | undefined
  if (found) return found
  const created = await gfetch(`${DRIVE_API}/files?fields=id`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name, mimeType: 'application/vnd.google-apps.folder', ...(parentId ? { parents: [parentId] } : {}),
    }),
  })
  if (!created.ok) throw new Error(`drive folder create failed: ${created.status} ${await created.text()}`)
  return (await created.json()).id as string
}

/**
 * PDFを folderPath（例: ['Salud 請求書・見積書', '2026年10月']）配下へ保存する。
 * 同名ファイルが既にあれば上書き（再実行しても重複しない）。
 */
export async function uploadPdfToDrive(
  userId: string, folderPath: string[], fileName: string, pdf: Buffer,
): Promise<{ id: string; webViewLink: string }> {
  const admin = createAdminClient()
  const { data: conn } = await admin
    .from('google_calendar_connections').select('refresh_token').eq('user_id', userId).maybeSingle()
  if (!conn) throw new Error('NOT_CONNECTED')
  const token = await accessTokenFor(conn.refresh_token)

  let parent: string | null = null
  for (const name of folderPath) parent = await findOrCreateFolder(name, parent, token)

  const esc = escapeDriveQuery(fileName)
  const q = `name = '${esc}' and '${parent}' in parents and trashed = false`
  const list = await gfetch(`${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!list.ok) throw new Error(`drive file search failed: ${list.status} ${await list.text()}`)
  const existingId = (await list.json()).files?.[0]?.id as string | undefined

  const boundary = 'salud' + Math.random().toString(36).slice(2)
  const meta = JSON.stringify(existingId ? { name: fileName } : { name: fileName, parents: [parent] })
  const body = Buffer.concat([
    Buffer.from(`--${boundary}

Content-Type: application/json; charset=UTF-8



${meta}

--${boundary}

Content-Type: application/pdf



`),
    pdf,
    Buffer.from(`

--${boundary}--`),
  ])
  const url = existingId
    ? `${DRIVE_UPLOAD_API}/files/${existingId}?uploadType=multipart&fields=id,webViewLink`
    : `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,webViewLink`
  const up = await gfetch(url, {
    method: existingId ? 'PATCH' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  })
  if (!up.ok) throw new Error(`drive upload failed: ${up.status} ${await up.text()}`)
  return up.json()
}

/**
 * Google ドキュメントのURLから本文（テキスト）を読む。連携済みメンバーのトークンを順に試す。
 * 読めなかった場合（共有されていない・ドキュメントではないURLなど）は、理由つきで例外を投げる。
 * ※ タブ機能のあるドキュメントは、先頭のタブのみ（Drive の export の仕様）。
 */
export async function readGoogleDocText(url: string): Promise<string> {
  const id = url.match(/\/document\/d\/([A-Za-z0-9_-]+)/)?.[1]
  if (!id) throw new Error('Googleドキュメントのリンクではありません')

  const admin = createAdminClient()
  const { data: conns } = await admin.from('google_calendar_connections').select('refresh_token')
  if (!conns || conns.length === 0) throw new Error('Google連携が設定されていません')

  let lastError = ''
  for (const conn of conns) {
    try {
      const token = await accessTokenFor(conn.refresh_token)
      const text = await exportDocText(id, token)
      if (text.trim()) return text
      lastError = 'ドキュメントが空でした'
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e)
    }
  }
  throw new Error(`ドキュメントを読めませんでした（共有設定をご確認ください）: ${lastError.slice(0, 120)}`)
}
