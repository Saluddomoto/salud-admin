import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { createAdminClient } from '@/lib/supabase-admin'
import { readGoogleDocText } from '@/lib/google'
import { wrapUpMonthlyMeeting, type MtgMinutes } from '@salud/ai'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

// 1つの議事録から渡す文字数の上限（長すぎる文字起こしでの失敗・費用増を防ぐ）
const MAX_MINUTES_CHARS = 60_000

// 月末MTGの議事録（登録された本文／Googleドキュメントのリンク先／貼り付け）と、その月の月報をふまえて、
// 「分析・決定事項・課題・タスク候補」を生成し、月ごとに1件保存する。役員 or admin のみ。
export async function POST(req: Request) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: 'ANTHROPIC_API_KEY が設定されていません' }, { status: 503 })
  }
  const supabase = createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const { data: me } = await supabase.from('profiles').select('is_executive, role').eq('id', user.id).single()
  if (!me || (me.is_executive !== true && me.role !== 'admin')) {
    return NextResponse.json({ error: '役員のみ利用できます' }, { status: 403 })
  }

  const body = (await req.json().catch(() => null)) as { period?: string; pastedText?: string } | null
  const period = body?.period
  if (!period) return NextResponse.json({ error: 'period が必要です' }, { status: 400 })

  const admin = createAdminClient()

  // --- 議事録の本文を集める ---
  const { data: notes } = await admin
    .from('meeting_notes')
    .select('title, transcript, summary, recording_url')
    .eq('period', period)
  const minutes: MtgMinutes[] = []
  const sources: { title: string; status: string }[] = []
  for (const n of notes ?? []) {
    let text = [n.summary, n.transcript].filter(Boolean).join('\n\n').trim()
    let status = text ? '登録された本文を使用' : ''
    if (!text && n.recording_url && /docs\.google\.com\/document/.test(n.recording_url)) {
      try {
        text = (await readGoogleDocText(n.recording_url)).trim()
        status = 'Googleドキュメントから読み取り'
      } catch (e) {
        status = e instanceof Error ? e.message : '読み取りに失敗'
      }
    } else if (!text) {
      status = '本文なし（リンクのみ）'
    }
    sources.push({ title: n.title, status })
    if (text) minutes.push({ title: n.title, text: text.slice(0, MAX_MINUTES_CHARS) })
  }
  const pasted = body?.pastedText?.trim()
  if (pasted) {
    minutes.push({ title: '貼り付けられた議事録', text: pasted.slice(0, MAX_MINUTES_CHARS) })
    sources.push({ title: '貼り付けられた議事録', status: '貼り付けを使用' })
  }
  if (minutes.length === 0) {
    return NextResponse.json({
      error: '議事録の本文を読み取れませんでした。' + sources.map(s => `${s.title}: ${s.status}`).join(' / ') +
        '。議事録の本文を、下の欄に貼り付けて、もう一度お試しください。',
      sources,
    }, { status: 400 })
  }

  // --- その月の月報・AI分析の要点（参考情報） ---
  const [{ data: reports }, { data: aiSummary }, { data: members }] = await Promise.all([
    admin.from('monthly_reports')
      .select('challenges, discussion_topics, next_month_actions, profiles(full_name)')
      .eq('period', period),
    admin.from('monthly_report_ai_summaries').select('overview, risks, discussion_agenda').eq('period', period).maybeSingle(),
    admin.from('profiles').select('full_name').eq('is_active', true),
  ])
  const digestParts: string[] = []
  if (aiSummary?.overview) digestParts.push(`【月報のAI分析・全体】${aiSummary.overview}`)
  const risks = (aiSummary?.risks ?? []) as string[]
  if (risks.length) digestParts.push(`【共通の課題】\n${risks.map(r => `・${r}`).join('\n')}`)
  for (const r of (reports ?? []) as unknown as { challenges: string | null; discussion_topics: string | null; next_month_actions: string | null; profiles: { full_name: string } | null }[]) {
    const lines = [
      r.challenges ? `課題: ${r.challenges}` : '',
      r.discussion_topics ? `議論したいこと: ${r.discussion_topics}` : '',
      r.next_month_actions ? `来月の取り組み: ${r.next_month_actions}` : '',
    ].filter(Boolean)
    if (lines.length) digestParts.push(`【${r.profiles?.full_name ?? '(不明)'}の月報】\n${lines.join('\n')}`)
  }

  let result
  try {
    result = await wrapUpMonthlyMeeting({
      period,
      today: new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10),
      minutes,
      reportsDigest: digestParts.join('\n\n').slice(0, 20_000),
      members: (members ?? []).map(m => m.full_name as string),
    })
  } catch (e) {
    console.error('月末MTG整理に失敗', e)
    return NextResponse.json({ error: e instanceof Error ? e.message : 'AIの整理に失敗しました' }, { status: 500 })
  }

  const tasks = result.tasks.map(t => ({ ...t, added: false }))
  const { data: saved, error: saveError } = await admin
    .from('monthly_mtg_wrapups')
    .upsert(
      {
        period,
        overview: result.overview,
        decisions: result.decisions,
        issues: result.issues,
        tasks,
        sources,
        generated_by: user.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'period' },
    )
    .select('updated_at')
    .single()
  if (saveError) console.error('月末MTG整理の保存に失敗', saveError)

  return NextResponse.json({
    overview: result.overview,
    decisions: result.decisions,
    issues: result.issues,
    tasks,
    sources,
    updatedAt: saved?.updated_at ?? null,
  })
}
