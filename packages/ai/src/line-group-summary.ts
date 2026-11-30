import Anthropic from '@anthropic-ai/sdk'

let client: Anthropic | null = null
function getClient(): Anthropic {
  if (!client) client = new Anthropic()
  return client
}

export interface LineGroupMessage {
  sender: string
  text: string
  /** 日本時間の表示用日時（例: 11/27 12:30） */
  at: string
}

export interface LineGroupSummary {
  overview: string
  decisions: string[]
  clientRequests: string[]
  todos: string[]
}

const SYSTEM_PROMPT =
  'あなたは補助金・Web制作の支援会社の社内記録係「スコアマン」です。' +
  'お客様（または外部パートナー）とのLINEグループでのやりとりを読み、あとから経緯を思い出せるように、事実に基づいて整理してください。' +
  '推測や、会話にない内容は書かないでください。雑談・あいさつは省き、業務に関わる内容だけを拾ってください。' +
  '発言者名は、そのまま使ってください。金額・日付・期限・ファイル名などの具体的な情報は、残してください。' +
  '結果は必ず record_summary ツールを使って報告してください。'

const SUMMARY_TOOL: Anthropic.Tool = {
  name: 'record_summary',
  description: 'LINEグループのやりとりを整理した結果を報告する',
  input_schema: {
    type: 'object',
    properties: {
      overview: { type: 'string', description: 'この期間に何が話されたかを、2〜4文の日本語で' },
      decisions: {
        type: 'array',
        items: { type: 'string' },
        description: '決まったこと・合意したこと（日付や金額を含める）。該当が無ければ空配列',
      },
      clientRequests: {
        type: 'array',
        items: { type: 'string' },
        description: 'お客様（先方）からの要望・質問・懸念。誰が言ったかが分かるように。該当が無ければ空配列',
      },
      todos: {
        type: 'array',
        items: { type: 'string' },
        description: '誰が・何を・いつまでに、という宿題・次のアクション。分かる範囲で担当者と期限を含める。該当が無ければ空配列',
      },
    },
    required: ['overview', 'decisions', 'clientRequests', 'todos'],
  },
}

/** LINEグループの発言（時系列）をClaudeに渡し、経緯の要約・決定事項・要望・宿題を生成する */
export async function summarizeLineGroup(params: {
  groupName: string
  customerName?: string | null
  messages: LineGroupMessage[]
}): Promise<LineGroupSummary> {
  const header =
    `グループ名: ${params.groupName}` +
    (params.customerName ? `\n顧客: ${params.customerName}` : '') +
    `\n発言数: ${params.messages.length}件\n`
  const log = params.messages.map(m => `[${m.at}] ${m.sender}: ${m.text}`).join('\n')

  const response = await getClient().messages.create({
    model: 'claude-opus-5',
    max_tokens: 4096,
    system: SYSTEM_PROMPT,
    tools: [SUMMARY_TOOL],
    tool_choice: { type: 'tool', name: SUMMARY_TOOL.name },
    messages: [{ role: 'user', content: `${header}\n--- やりとり ---\n${log}` }],
  })

  if (response.stop_reason === 'max_tokens') {
    throw new Error('AIの応答が長すぎて途中で切れました。もう一度お試しください')
  }
  const toolBlock = response.content.find(
    (block): block is Anthropic.ToolUseBlock => block.type === 'tool_use' && block.name === SUMMARY_TOOL.name,
  )
  if (!toolBlock) throw new Error('AI要約の結果を取得できませんでした')

  const parsed = toolBlock.input as Partial<LineGroupSummary>
  return {
    overview: parsed.overview ?? '',
    decisions: parsed.decisions ?? [],
    clientRequests: parsed.clientRequests ?? [],
    todos: parsed.todos ?? [],
  }
}
