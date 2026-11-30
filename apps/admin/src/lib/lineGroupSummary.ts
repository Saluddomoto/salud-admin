import { summarizeLineGroup, type LineGroupMessage } from '@salud/ai'
import { createAdminClient } from '@/lib/supabase-admin'

// 1回のAI要約に渡す発言の上限（古い順に、前回の要約より後の分だけ。多すぎる場合は新しい方を優先）
const MAX_MESSAGES = 400

function toJst(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000)
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
}

export type SummarizeResult =
  | { ok: true; summaryId: string; messageCount: number }
  | { ok: false; reason: 'no_group' | 'no_new_messages' | 'failed'; message: string }

// LINEグループの「前回の要約より後」の発言をAIでまとめ、line_group_summaries に保存する。
// 画面の「要約する」ボタン（手動）と、将来の定期実行（毎晩など）の両方から使う。
export async function summarizeLineGroupNow(lineGroupId: string, generatedBy: string | null): Promise<SummarizeResult> {
  const admin = createAdminClient()

  const { data: group } = await admin
    .from('line_groups')
    .select('line_group_id, group_name, customers(company_name)')
    .eq('line_group_id', lineGroupId)
    .maybeSingle()
  if (!group) return { ok: false, reason: 'no_group', message: 'グループが見つかりません' }

  const { data: last } = await admin
    .from('line_group_summaries')
    .select('period_to')
    .eq('line_group_id', lineGroupId)
    .order('period_to', { ascending: false })
    .limit(1)
    .maybeSingle()
  const since: string | null = last?.period_to ?? null

  let q = admin
    .from('messages')
    .select('sender_name, body, received_at')
    .eq('channel', 'line')
    .eq('line_group_id', lineGroupId)
    .order('received_at', { ascending: false })
    .limit(MAX_MESSAGES)
  if (since) q = q.gt('received_at', since)
  const { data: rows, error } = await q
  if (error) return { ok: false, reason: 'failed', message: '発言の取得に失敗しました' }

  const ordered = (rows ?? []).filter(r => (r.body ?? '').trim()).reverse() // 古い順に戻す
  if (ordered.length === 0) {
    return { ok: false, reason: 'no_new_messages', message: '前回の要約より後の、新しい発言がありません' }
  }

  const customer = group.customers as unknown as { company_name: string } | null
  const messages: LineGroupMessage[] = ordered.map(r => ({
    sender: r.sender_name ?? '(不明)',
    text: r.body as string,
    at: toJst(r.received_at as string),
  }))

  let summary
  try {
    summary = await summarizeLineGroup({
      groupName: group.group_name ?? '(名称不明のグループ)',
      customerName: customer?.company_name ?? null,
      messages,
    })
  } catch (e) {
    console.error('LINEグループ要約に失敗', e)
    return { ok: false, reason: 'failed', message: e instanceof Error ? e.message : 'AI要約に失敗しました' }
  }

  const { data: saved, error: saveError } = await admin
    .from('line_group_summaries')
    .insert({
      line_group_id: lineGroupId,
      period_from: ordered[0]!.received_at,
      period_to: ordered[ordered.length - 1]!.received_at,
      message_count: ordered.length,
      overview: summary.overview,
      decisions: summary.decisions,
      client_requests: summary.clientRequests,
      todos: summary.todos,
      generated_by: generatedBy,
    })
    .select('id')
    .single()
  if (saveError || !saved) {
    console.error('LINEグループ要約の保存に失敗', saveError)
    return { ok: false, reason: 'failed', message: '要約の保存に失敗しました' }
  }
  return { ok: true, summaryId: saved.id as string, messageCount: ordered.length }
}
