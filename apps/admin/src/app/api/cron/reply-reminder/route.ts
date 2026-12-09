import { NextResponse } from 'next/server'
import { linePush } from '@salud/line'
import { classifyReplyNeeded } from '@salud/ai'
import { createAdminClient } from '@/lib/supabase-admin'
import { notifyGroupToken } from '@/lib/line-notify-token'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const REMINDER_THRESHOLD_MS = 3 * 3600_000 // 受信から3時間経っても未返信ならリマインド対象
const BUSINESS_HOUR_START = 9  // JST 9:00 より前は送らない
const BUSINESS_HOUR_END   = 19 // JST 19:00 以降は送らない

// 未返信メッセージのリマインド（Supabase pg_cron から毎時0分に起動、営業時間内のみ送信）。
// 受信トレイの messages（LINEのみ）を対象に、needs_reply=true のまま3時間以上経過し、
// まだリマインド未送信（reminder_sent_at IS NULL）のものをまとめて通知する。
// 対象は1:1・LINEグループのメッセージ両方（グループはスタッフの発言で needs_reply が
// 解消される＝ apps/admin/src/app/api/line/webhook/route.ts 側の処理）。
// 宛先は毎朝のダイジェストと同じ（line_user_id 登録済み・稼働中・digest_enabled）。
export async function GET(req: Request) {
  const cronSecret  = process.env.CRON_SECRET
  const accessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN
  if (!cronSecret || req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  if (!accessToken) {
    return NextResponse.json({ error: 'LINE_CHANNEL_ACCESS_TOKEN が未設定です' }, { status: 503 })
  }

  // サーバーは UTC で動くため JST の「今の時刻」を明示的に計算する
  const jstNow  = new Date(Date.now() + 9 * 3600_000)
  const jstHour = jstNow.getUTCHours()
  const jstDay  = jstNow.getUTCDay() // 0=日, 6=土
  if (jstDay === 0 || jstDay === 6) {
    return NextResponse.json({ ok: true, skipped: 'weekend' })
  }
  if (jstHour < BUSINESS_HOUR_START || jstHour >= BUSINESS_HOUR_END) {
    return NextResponse.json({ ok: true, skipped: 'outside business hours' })
  }

  const admin = createAdminClient()
  const threshold = new Date(Date.now() - REMINDER_THRESHOLD_MS).toISOString()

  let pendingQuery = admin
    .from('messages')
    .select('id, sender_name, company_name, body, received_at, line_user_id, line_group_id')
    .eq('channel', 'line')
    .eq('needs_reply', true)
    .is('dismissed_at', null)
    .is('reminder_sent_at', null)
    .lte('received_at', threshold)
    .order('received_at')
  // 既定は既存の公式LINE(@388rsdlz)のみ。補助金の窓口も対象にするときは LINE_NOTIFY_INCLUDE_HOJOKIN=1
  if (process.env.LINE_NOTIFY_INCLUDE_HOJOKIN !== '1') pendingQuery = pendingQuery.is('line_account', null)
  const { data: pending, error: pendingError } = await pendingQuery

  if (pendingError) {
    console.error('reply-reminder: fetch failed', pendingError)
    return NextResponse.json({ error: 'fetch failed' }, { status: 500 })
  }
  if (!pending || pending.length === 0) {
    return NextResponse.json({ ok: true, sent: 0, pending: 0 })
  }

  // 会話ごとに最新の1件だけを見る（お客様が続けて送っても、通知は1会話1行）。
  // 「ありがとうございます」のように会話が終わっているものは、AIで判定して通知しない。
  type Pending = NonNullable<typeof pending>[number]
  const convKey = (m: Pending) => m.line_group_id ?? m.line_user_id ?? m.id
  const byConv = new Map<string, Pending[]>()
  for (const m of pending) {
    const k = convKey(m)
    byConv.set(k, [...(byConv.get(k) ?? []), m])
  }

  const toNotify: Pending[] = []
  const handledIds: string[] = []
  for (const group of byConv.values()) {
    const sorted = [...group].sort((a, b) => a.received_at.localeCompare(b.received_at))
    const latest = sorted[sorted.length - 1]
    if (!latest) continue
    const previous = sorted.slice(-4, -1).map(m => m.body)
    const verdict = await classifyReplyNeeded(latest.body, previous)
    handledIds.push(...sorted.map(m => m.id))
    if (verdict.needsReply) toNotify.push(latest)
  }

  let sent = 0
  if (toNotify.length > 0) {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? ''
    const lines: string[] = [`⚠️ お客様のLINEに、3時間以上返信できていないものが ${toNotify.length} 件あります`, '']
    lines.push(...toNotify.slice(0, 10).map(m => {
      const who = m.company_name ? `${m.company_name} / ${m.sender_name}` : m.sender_name
      const snippet = m.body.length > 30 ? `${m.body.slice(0, 30)}…` : m.body
      return `・${who}「${snippet}」`
    }))
    if (toNotify.length > 10) lines.push(`他 ${toNotify.length - 10} 件`)
    lines.push('', '返信が不要なものは、受信トレイで「対応不要」にしてください。')
    if (appUrl) lines.push(appUrl)
    const text = lines.join('\n')

    // 通知専用グループがあればそこへ。なければ、従来どおりダイジェスト対象のメンバー個人へ。
    const groupId = process.env.LINE_NOTIFY_GROUP_ID
    if (groupId) {
      try {
        await linePush(groupId, [{ type: 'text', text }], notifyGroupToken() ?? accessToken)
        sent = 1
      } catch (e) {
        console.error('reply-reminder: group push failed', e)
      }
    } else {
      const { data: members } = await admin
        .from('profiles')
        .select('id, full_name, line_user_id')
        .not('line_user_id', 'is', null)
        .eq('is_active', true)
        .eq('digest_enabled', true)
      for (const m of members ?? []) {
        try {
          await linePush(m.line_user_id!, [{ type: 'text', text }], accessToken)
          sent++
        } catch (e) {
          console.error(`reply-reminder: push failed for ${m.full_name}`, e)
        }
      }
    }
  }

  // 判定済みのもの（通知した・不要と判断した）は、次回以降また判定しない
  const { error: updateError } = await admin.from('messages')
    .update({ reminder_sent_at: new Date().toISOString() })
    .in('id', handledIds)
  if (updateError) console.error('reply-reminder: reminder_sent_at update failed', updateError)

  return NextResponse.json({ ok: true, sent, pending: pending.length, notified: toNotify.length })
}
