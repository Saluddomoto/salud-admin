import { NextResponse } from 'next/server'
import holiday_jp from '@holiday-jp/holiday_jp'
import { linePush } from '@salud/line'
import { createAdminClient } from '@/lib/supabase-admin'
import { syncGoogleCalendars } from '@/lib/google'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// 毎朝の LINE ダイジェスト（Vercel Cron から毎日 08:00 JST に起動）。
// 各メンバー（profiles.line_user_id 登録者）に、本人の今日の予定・期限タスク・
// 全体の要返信メッセージ数を送る。
// 土日・日本の祝日は配信を行わない。
export async function GET(req: Request) {
  const cronSecret  = process.env.CRON_SECRET
  const accessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN
  if (!cronSecret || req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  if (!accessToken) {
    return NextResponse.json({ error: 'LINE_CHANNEL_ACCESS_TOKEN が未設定です' }, { status: 503 })
  }

  // サーバーは UTC で動くため JST の「今日」を明示的に計算する
  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
  const todayJst = new Date(today)
  const dow = todayJst.getUTCDay() // 0=日, 6=土
  const isWeekend = dow === 0 || dow === 6
  const isHoliday = holiday_jp.isHoliday(todayJst)
  if (isWeekend || isHoliday) {
    return NextResponse.json({ ok: true, skipped: true, reason: isHoliday ? 'holiday' : 'weekend', sent: 0 })
  }

  // 配信前に Google カレンダーを最新化（失敗しても配信は続行）
  // 結果は、定期実行の応答に残す（失敗しても配信は続行するが、原因は後から追える）
  let googleSync: { synced?: number; errors?: string[] } | { skipped: string } = { skipped: 'GOOGLE_CLIENT_ID 未設定' }
  if (process.env.GOOGLE_CLIENT_ID) {
    googleSync = await syncGoogleCalendars({ force: true }).catch(e => {
      console.error('digest: google sync failed', e)
      return { errors: [e instanceof Error ? e.message : String(e)] }
    })
  }

  const admin = createAdminClient()
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? ''

  const [{ data: members }, { data: allProfiles }, { data: events }, { data: tasks }, { count: needsReply }] = await Promise.all([
    admin.from('profiles').select('id, full_name, line_user_id')
      .not('line_user_id', 'is', null).eq('is_active', true).eq('digest_enabled', true),
    admin.from('profiles').select('id, full_name'),
    admin.from('events').select('title, start_time, end_time, assigned_user_id')
      .eq('event_date', today).order('start_time'),
    admin.from('tasks').select('title, due_date, assigned_user_id')
      .lte('due_date', today).neq('status', 'done').order('due_date'),
    admin.from('messages').select('id', { count: 'exact', head: true })
      .eq('needs_reply', true),
  ])

  const nameOf = new Map((allProfiles ?? []).map(p => [p.id, p.full_name]))

  const dateLabel = `${Number(today.slice(5, 7))}/${Number(today.slice(8, 10))}`
  let sent = 0

  for (const m of members ?? []) {
    const myEvents = (events ?? []).filter(e => e.assigned_user_id === m.id)
    const myTasks  = (tasks ?? []).filter(t => t.assigned_user_id === m.id)

    const lines: string[] = [`おはようございます、${m.full_name}さん（${dateLabel}）`, '']

    lines.push('📅 今日の予定')
    lines.push(myEvents.length
      ? myEvents.map(e => `・${e.start_time.slice(0, 5)} ${e.title}`).join('\n')
      : '・予定はありません')

    lines.push('', '✅ 期限を迎えるタスク')
    lines.push(myTasks.length
      ? myTasks.map(t => `・${t.title}（期限 ${t.due_date}）`).join('\n')
      : '・期限のタスクはありません')

    // チーム全体の予定（自分以外の分も共有）
    // 神前さんへの通知には堂本さんの予定を含めない（本人希望）
    const teamEvents = (events ?? []).filter(e =>
      e.assigned_user_id !== m.id &&
      !(m.full_name === '神前元紀' && nameOf.get(e.assigned_user_id) === '堂本')
    )
    if (teamEvents.length) {
      lines.push('', '👥 チームの予定')
      lines.push(teamEvents
        .map(e => `・${e.start_time.slice(0, 5)} ${e.title}（${nameOf.get(e.assigned_user_id) ?? '—'}）`)
        .join('\n'))
    }

    if ((needsReply ?? 0) > 0) {
      lines.push('', `💬 要返信メッセージが ${needsReply} 件あります`)
    }
    if (appUrl) lines.push('', appUrl)

    try {
      await linePush(m.line_user_id!, [{ type: 'text', text: lines.join('\n') }], accessToken)
      sent++
    } catch (e) {
      console.error(`daily-digest: push failed for ${m.full_name}`, e)
    }
  }

  return NextResponse.json({ ok: true, sent, members: members?.length ?? 0, googleSync })
}
