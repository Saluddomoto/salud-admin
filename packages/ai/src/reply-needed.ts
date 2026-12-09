import Anthropic from '@anthropic-ai/sdk'

let client: Anthropic | null = null
function getClient(): Anthropic {
  if (!client) client = new Anthropic()
  return client
}

const SYSTEM_PROMPT =
  'お客様から公式LINEに届いた最新のメッセージを見て、会社側からの返信が必要かどうかを判定するアシスタントです。' +
  '次のように、会話がすでに終わっていて返信が不要なものは needs_reply を false にしてください: ' +
  'お礼だけ（ありがとうございます等）、了解・承知・わかりましたなどの相槌、挨拶だけ、スタンプや絵文字だけ、' +
  'こちらの案内に対する「確認しました」の報告。' +
  '次のものは true にしてください: 質問、依頼、相談、日程や金額の確認、資料や書類の送付（確認が必要なもの）、' +
  '不満やトラブル、判断に迷うもの。迷ったときは true にすること。' +
  '出力は次のJSON形式のみとし、前後に説明文やマークダウンのコードブロック記法を付けないこと: ' +
  '{"needs_reply": boolean, "reason": string}。reason は20字以内の日本語。'

export interface ReplyNeeded {
  needsReply: boolean
  reason: string
}

/** お客様の最新メッセージ（と直前の発言）を見て、返信が必要かをAI(Haiku)で判定する。失敗時は「必要」とみなす */
export async function classifyReplyNeeded(
  latest: string,
  previous: string[] = [],
): Promise<ReplyNeeded> {
  const userContent =
    (previous.length ? `直前のお客様の発言:\n${previous.map(t => `- ${t}`).join('\n')}\n\n` : '') +
    `最新のメッセージ: ${latest}`

  try {
    const response = await getClient().messages.create({
      model: 'claude-haiku-4-5',
      max_tokens: 200,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userContent }],
    })
    const block = response.content.find((b) => b.type === 'text')
    if (!block || block.type !== 'text') return { needsReply: true, reason: '判定不能' }
    const json = block.text.trim().replace(/^```(json)?/, '').replace(/```$/, '').trim()
    const parsed = JSON.parse(json) as { needs_reply?: boolean; reason?: string }
    return { needsReply: parsed.needs_reply !== false, reason: parsed.reason ?? '' }
  } catch {
    return { needsReply: true, reason: '判定失敗' }
  }
}
