import { NextResponse } from 'next/server'
import { syncGoogleCalendars, syncGoogleMeetMinutes } from '@/lib/google'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

// Google連携の定期同期（カレンダー → 予定、Meet Recordings → 議事録）。
// 朝の配信（daily-digest）とは別に、30分ごとに pg_cron から CRON_SECRET 付きで叩く。
// 失敗した理由は応答のJSONに残る（pg_cron の応答テーブル net._http_response で確認できる）。
export async function GET(req: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  if (!process.env.GOOGLE_CLIENT_ID) {
    return NextResponse.json({ error: 'Google 環境変数が未設定です' }, { status: 503 })
  }

  const calendar = await syncGoogleCalendars({ force: true })
    .catch(e => ({ errors: [e instanceof Error ? e.message : String(e)] }))
  const drive = await syncGoogleMeetMinutes({ force: true })
    .catch(e => ({ errors: [e instanceof Error ? e.message : String(e)] }))

  return NextResponse.json({ ok: true, calendar, drive })
}
