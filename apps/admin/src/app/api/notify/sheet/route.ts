import { NextResponse } from 'next/server'
import { linePush } from '@salud/line'
import { notifyGroupToken } from '@/lib/line-notify-token'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// クライアントが記入するスプレッドシートが更新されたとき、社内の通知専用グループに知らせる。
// Googleスプレッドシート側のApps Script(docs/apps-script/sheet-notify.gs)から呼ぶ。
// POST /api/notify/sheet   Authorization: Bearer SHEET_NOTIFY_SECRET
// body: { client: string, sheet: string, url: string, count: number, cells?: string[] }
export async function POST(req: Request) {
  const secret      = process.env.SHEET_NOTIFY_SECRET
  const accessToken = notifyGroupToken()
  const to          = process.env.LINE_NOTIFY_GROUP_ID
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  if (!accessToken || !to) {
    return NextResponse.json({ error: 'LINE_CHANNEL_ACCESS_TOKEN / LINE_NOTIFY_GROUP_ID が未設定です' }, { status: 503 })
  }

  const body = await req.json().catch(() => null) as {
    client?: string; sheet?: string; url?: string; count?: number; cells?: string[]
  } | null
  if (!body) return NextResponse.json({ error: 'invalid body' }, { status: 400 })

  const cells = (body.cells ?? []).slice(0, 8).join(', ')
  const lines = [
    '【シート更新】スプレッドシートが更新されました',
    `お客様: ${(body.client ?? '').slice(0, 60) || '（未設定）'}`,
    `シート: ${(body.sheet ?? '').slice(0, 60) || '（不明）'}`,
    `変更: ${Number(body.count) || 1}件${cells ? `（${cells}）` : ''}`,
    body.url ? `開く: ${body.url}` : '',
  ].filter(Boolean)

  try {
    await linePush(to, [{ type: 'text', text: lines.join('\n').slice(0, 1800) }], accessToken)
  } catch (e) {
    console.error('notify/sheet: line push failed', e)
    return NextResponse.json({ error: 'line push failed' }, { status: 502 })
  }
  return NextResponse.json({ ok: true })
}
