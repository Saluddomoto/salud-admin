import Anthropic from '@anthropic-ai/sdk'

let client: Anthropic | null = null
function getClient(): Anthropic {
  if (!client) client = new Anthropic()
  return client
}

export interface MtgMinutes {
  title: string
  text: string
}

export interface MtgWrapupTask {
  title: string
  /** 担当（メンバー名の一覧から選ぶ。決まっていなければ null） */
  assignee: string | null
  /** 期限（YYYY-MM-DD）。議事録に書かれていなければ null */
  dueDate: string | null
  priority: 'high' | 'medium' | 'low'
  /** 背景・補足（任意） */
  note: string
}

export interface MtgWrapup {
  overview: string
  decisions: string[]
  issues: string[]
  tasks: MtgWrapupTask[]
}

const SYSTEM_PROMPT =
  'あなたは中小企業の役員会議（月末MTG）の書記兼アドバイザーです。' +
  '会議の議事録と、その月の役員月報の要点を読み、MTGのあとにすぐ動けるように整理してください。' +
  '【分析】会議全体で何が話され、会社として何が見えたか（月報の状況との関係も含める）を3〜6文で。' +
  '【決定事項】議事録に「決まった・合意した」と読み取れることだけを書く。推測で決定事項を作らない。' +
  '【課題】会議で挙がった課題、または議事録と月報から見える未解決の課題。誰かの責任追及ではなく、仕組み・進め方の課題として書く。' +
  '【タスク】議事録に出てきた宿題・次のアクションを、1件1行動の具体的な文にする。' +
  '担当者は、議事録で名前が出ている場合だけ、渡されたメンバー名の一覧から選ぶ。不明なら null。' +
  '期限は、議事録に日付や「今週中」などの表現があるときだけ YYYY-MM-DD にする（今日の日付が渡される）。不明なら null。' +
  '議事録にないタスクを、あなたの提案として勝手に増やさない。' +
  '結果は必ず record_wrapup ツールで報告してください。'

const WRAPUP_TOOL: Anthropic.Tool = {
  name: 'record_wrapup',
  description: '月末MTGの整理結果を構造化して報告する',
  input_schema: {
    type: 'object',
    properties: {
      overview: { type: 'string', description: '分析。3〜6文の日本語' },
      decisions: {
        type: 'array',
        items: { type: 'string' },
        description: '決定事項。議事録から読み取れるもののみ。簡潔な日本語。なければ空配列',
      },
      issues: {
        type: 'array',
        items: { type: 'string' },
        description: '課題。簡潔な日本語の箇条書き。なければ空配列',
      },
      tasks: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'タスク名。「〜する」の形で、1件1行動' },
            assignee: { type: ['string', 'null'], description: '担当者名（メンバー一覧から。不明なら null）' },
            dueDate: { type: ['string', 'null'], description: '期限 YYYY-MM-DD（不明なら null）' },
            priority: { type: 'string', enum: ['high', 'medium', 'low'] },
            note: { type: 'string', description: '背景・補足。なければ空文字' },
          },
          required: ['title', 'assignee', 'dueDate', 'priority', 'note'],
        },
        description: '議事録から抽出した、宿題・次のアクション',
      },
    },
    required: ['overview', 'decisions', 'issues', 'tasks'],
  },
}

/** 月末MTGの議事録＋その月の月報の要点から、分析・決定事項・課題・タスク候補を生成する */
export async function wrapUpMonthlyMeeting(params: {
  period: string
  today: string
  minutes: MtgMinutes[]
  reportsDigest: string
  members: string[]
}): Promise<MtgWrapup> {
  const minutesText = params.minutes.map(m => `■ ${m.title}\n${m.text}`).join('\n\n---\n\n')
  const userContent =
    `対象月: ${params.period}\n今日の日付: ${params.today}\n` +
    `メンバー名の一覧: ${params.members.join('、')}\n\n` +
    `=== 月末MTGの議事録 ===\n${minutesText}\n\n` +
    `=== その月の役員月報・AI分析の要点（参考） ===\n${params.reportsDigest || '(なし)'}`

  const response = await getClient().messages.create({
    model: 'claude-opus-5',
    max_tokens: 4096,
    system: SYSTEM_PROMPT,
    tools: [WRAPUP_TOOL],
    tool_choice: { type: 'tool', name: WRAPUP_TOOL.name },
    messages: [{ role: 'user', content: userContent }],
  })
  if (response.stop_reason === 'max_tokens') {
    throw new Error('AIの応答が長すぎて途中で切れました。もう一度お試しください')
  }
  const toolBlock = response.content.find(
    (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use' && b.name === WRAPUP_TOOL.name,
  )
  if (!toolBlock) throw new Error('AIの整理結果を取得できませんでした')

  const parsed = toolBlock.input as Partial<MtgWrapup>
  return {
    overview: parsed.overview ?? '',
    decisions: parsed.decisions ?? [],
    issues: parsed.issues ?? [],
    tasks: (parsed.tasks ?? []).map(t => ({
      title: t.title,
      assignee: t.assignee ?? null,
      dueDate: t.dueDate ?? null,
      priority: t.priority ?? 'medium',
      note: t.note ?? '',
    })),
  }
}
