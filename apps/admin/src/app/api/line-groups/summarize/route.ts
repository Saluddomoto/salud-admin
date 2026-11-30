import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { summarizeLineGroupNow } from '@/lib/lineGroupSummary'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

// 画面の「要約する」ボタンから呼ばれる。指定したLINEグループの、前回の要約より後の発言をAIでまとめて保存する。
export async function POST(req: Request) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: 'ANTHROPIC_API_KEY が設定されていません' }, { status: 503 })
  }
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const body = (await req.json().catch(() => null)) as { lineGroupId?: string } | null
  if (!body?.lineGroupId) return NextResponse.json({ error: 'lineGroupId が必要です' }, { status: 400 })

  const result = await summarizeLineGroupNow(body.lineGroupId, user.id)
  if (!result.ok) {
    const status = result.reason === 'failed' ? 500 : 400
    return NextResponse.json({ error: result.message }, { status })
  }
  return NextResponse.json({ ok: true, messageCount: result.messageCount })
}
