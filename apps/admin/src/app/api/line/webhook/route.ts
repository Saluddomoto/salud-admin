import { NextResponse } from 'next/server'
import {
  getLineGroupMemberProfile,
  getLineGroupSummary,
  getLineMessageContent,
  getLineProfile,
  linePush,
  lineReply,
  verifyLineSignature,
  type LineWebhookBody,
} from '@salud/line'
import { createAdminClient } from '@/lib/supabase-admin'
import { notifyGroupToken } from '@/lib/line-notify-token'
import { parseEventMessage } from '@/lib/line-event-parser'
import { classifyLineMessageForTask } from '@salud/ai'

type AdminClient = ReturnType<typeof createAdminClient>

// LINEグループで送られた画像・ファイルを保存する（スコアマン）。1件20MBまで。
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024

function extensionOf(name: string | undefined, contentType: string): string {
  const m = name?.match(/\.[A-Za-z0-9]{1,8}$/)
  if (m) return m[0].toLowerCase()
  if (contentType.includes('jpeg')) return '.jpg'
  if (contentType.includes('png')) return '.png'
  if (contentType.includes('gif')) return '.gif'
  if (contentType.includes('webp')) return '.webp'
  if (contentType.includes('pdf')) return '.pdf'
  return ''
}

// 保存に失敗しても、発言の記録（「…を受信しました」の一文）は残す。
async function saveLineAttachment(
  admin: AdminClient,
  params: {
    messageRowId: string
    groupId: string
    lineMessageId: string
    kind: 'image' | 'file'
    fileName?: string
    declaredSize?: number
    accessToken: string
  },
) {
  try {
    if (params.declaredSize && params.declaredSize > MAX_ATTACHMENT_BYTES) {
      await admin.from('messages').update({
        body: `（ファイル「${params.fileName ?? ''}」は20MBを超えているため、保存していません）`,
      }).eq('id', params.messageRowId)
      return
    }
    const content = await getLineMessageContent(params.lineMessageId, params.accessToken, MAX_ATTACHMENT_BYTES)
    if (!content) return
    // 保存先のキーは英数字のみ（日本語のファイル名は、元の名前を別の列に持たせる）
    const path = `${params.groupId}/${params.lineMessageId}${extensionOf(params.fileName, content.contentType)}`
    const { error: uploadError } = await admin.storage
      .from('line-attachments')
      .upload(path, content.buffer, { contentType: content.contentType, upsert: true })
    if (uploadError) { console.error('LINE webhook: attachment upload failed', uploadError); return }
    const displayName = params.kind === 'file'
      ? (params.fileName ?? 'ファイル')
      : `画像_${params.lineMessageId}${extensionOf(undefined, content.contentType)}`
    await admin.from('messages').update({
      attachment_path: path,
      attachment_name: displayName,
      attachment_kind: params.kind,
      attachment_size: content.buffer.length,
      body: params.kind === 'file' ? `（ファイル: ${displayName}）` : '（画像）',
    }).eq('id', params.messageRowId)
  } catch (e) {
    console.error('LINE webhook: saveLineAttachment failed', e)
  }
}

// グループ/複数人トークを初回検知時に line_groups へ登録する（既存なら何もしない）
async function ensureLineGroup(admin: AdminClient, groupId: string, accessToken: string) {
  const { data: existing } = await admin
    .from('line_groups')
    .select('id')
    .eq('line_group_id', groupId)
    .maybeSingle()
  if (existing) return

  const summary = await getLineGroupSummary(groupId, accessToken)
  const { error } = await admin.from('line_groups').insert({
    line_group_id: groupId,
    group_name: summary?.groupName ?? null,
  })
  if (error) console.error('LINE webhook: line_groups insert failed', error)
}

// グループ内の発言をAI(Haiku)で判定し、タスク候補なら下書きとしてtasksに挿入する
// （承認待ち = source='ai_line' AND reviewed_at IS NULL、タスク管理画面でレビューする）
async function maybeCreateTaskDraft(
  admin: AdminClient,
  params: { groupName: string | null; senderName: string; text: string; sourceMessageId: string | null },
) {
  try {
    const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
    const candidate = await classifyLineMessageForTask(params.text, {
      senderName: params.senderName,
      groupName: params.groupName,
      today,
    })
    if (!candidate.isTask || !candidate.title) return

    const { error } = await admin.from('tasks').insert({
      title:              candidate.title,
      description:        `LINEグループ「${params.groupName ?? '不明'}」の発言（${params.senderName}）: 「${params.text}」`,
      status:              'todo',
      priority:            'medium',
      due_date:            candidate.dueDate,
      project_id:          null,
      assigned_user_id:    null,
      source:              'ai_line',
      source_message_id:   params.sourceMessageId,
    })
    if (error) console.error('LINE webhook: task draft insert failed', error)
  } catch (e) {
    console.error('LINE webhook: task classification failed', e)
  }
}

// 通知専用グループ(LINE_NOTIFY_GROUP_ID)に1通送る。未設定・失敗しても、受信処理は止めない。
async function notifyStaffGroup(text: string) {
  const to = process.env.LINE_NOTIFY_GROUP_ID
  const token = notifyGroupToken()
  if (!to || !token) return
  try {
    await linePush(to, [{ type: 'text', text }], token)
  } catch (e) {
    console.error('LINE webhook: notify group failed', e)
  }
}

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const USAGE_REPLY = [
  '予定として登録できませんでした🙏',
  '日付と時刻を入れて送ってください。例:',
  '',
  '予定 7/10 14:00 山田製作所 打ち合わせ',
  '予定 7/10 14:00-15:30 テックス商談',
].join('\n')

// LINE 公式アカウントへのメッセージを処理する。
// - 社内メンバー（profiles.line_user_id 登録者）から → 予定として解析しスケジュールに登録
// - それ以外（顧客・未登録） → 受信トレイ（messages）に「要返信」で取り込む
// LINE Developers コンソールで Webhook URL に https://<host>/api/line/webhook を設定する。
// 受け付ける公式LINE。既存のもの（account=null）に加えて、環境変数が設定されている場合だけ
// 「補助金の窓口」（account='hojokin'）も受け付ける。同じ Webhook URL を共有し、署名で判別する。
type LineChannel = { account: string | null; secret: string; accessToken: string }

function loadLineChannels(): LineChannel[] {
  const channels: LineChannel[] = []
  const secret = process.env.LINE_CHANNEL_SECRET
  const token  = process.env.LINE_CHANNEL_ACCESS_TOKEN
  if (secret && token) channels.push({ account: null, secret, accessToken: token })

  const hojokinSecret = process.env.LINE_HOJOKIN_CHANNEL_SECRET
  const hojokinToken  = process.env.LINE_HOJOKIN_CHANNEL_ACCESS_TOKEN
  if (hojokinSecret && hojokinToken) {
    channels.push({ account: 'hojokin', secret: hojokinSecret, accessToken: hojokinToken })
  }
  return channels
}

// LINEメニューから届く定型文（これで始まるメッセージに自動返信する）
const TEMPLATE_PHRASE = 'まず初めに、簡単なアンケートにご回答ください'

// 初めて連絡してきた／定型文を送ってきたお客様への自動返信（@388rsdlz）
const FIRST_CONTACT_REPLY = [
  'この度はご相談いただき、ありがとうございます😊',
  'ご相談内容に合わせて、適切なご案内をさせていただきます。',
  '',
  'まずは、LINEメニューの「チャットに相談」を押していただき、アンケートへのご回答をお願いいたします。',
  'ご記入が完了しましたら、こちらのチャットに一言ご連絡いただけますと幸いです。',
  '',
  '確認後、担当者よりご案内させていただきます！',
  'どうぞよろしくお願いいたします🙇‍♂️',
].join('\n')

export async function POST(req: Request) {
  const channels = loadLineChannels()
  if (channels.length === 0) {
    return NextResponse.json({ error: 'LINE 環境変数が未設定です' }, { status: 503 })
  }

  const rawBody   = await req.text()
  const signature = req.headers.get('x-line-signature')
  const channel   = channels.find(c => verifyLineSignature(rawBody, signature, c.secret))
  if (!channel) {
    return NextResponse.json({ error: 'invalid signature' }, { status: 401 })
  }
  const accessToken = channel.accessToken

  const body = JSON.parse(rawBody) as LineWebhookBody
  const admin = createAdminClient()

  for (const event of body.events ?? []) {
    if (event.type !== 'message' || !event.message) continue

    const text = event.message.type === 'text'
      ? (event.message.text ?? '')
      : `（${event.message.type} メッセージを受信しました。LINE アプリで確認してください）`

    const userId     = event.source?.userId ?? null
    const sourceType = event.source?.type ?? 'user'
    const isGroup    = sourceType === 'group' || sourceType === 'room'
    const groupId    = sourceType === 'group' ? event.source?.groupId ?? null
                      : sourceType === 'room'  ? event.source?.roomId ?? null
                      : null
    let senderName = 'LINE ユーザー'
    let companyName: string | null = null

    // 社内メンバーが「個人トーク」で送った場合のみ、予定登録コマンドとして処理する
    // （グループ/複数人トークで同じ扱いをすると、クライアントの目の前で
    //   「予定として登録できませんでした」と誤返信してしまうため対象外にする）
    if (!isGroup && userId) {
      const { data: staff } = await admin
        .from('profiles')
        .select('id, full_name')
        .eq('line_user_id', userId)
        .maybeSingle()

      if (staff) {
        let reply = USAGE_REPLY
        // 社内メンバー向けの動作確認: 「通知テスト」と送ると、通知専用グループに見本が届く（実際のお客様の連絡と同じ送信経路）
        if (!channel.account && event.message.type === 'text' && text.trim() === '通知テスト') {
          await notifyStaffGroup([
            '【テスト】通知グループの動作確認です',
            `送信者: ${staff.full_name}（社内）`,
            '本物のお客様の連絡は、「【LINE新着】」で届きます。',
          ].join('\n'))
          if (event.replyToken) {
            await lineReply(event.replyToken, [{ type: 'text', text: '通知グループにテストを送りました。届いたか確認してください。' }], accessToken)
              .catch(e => console.error('LINE webhook: reply failed', e))
          }
          continue
        }
        const parsed = event.message.type === 'text' ? parseEventMessage(text) : null
        if (parsed) {
          const { error } = await admin.from('events').insert({
            ...parsed,
            assigned_user_id: staff.id,
            created_by:       staff.id,
            notes:            'LINE から登録',
          })
          reply = error
            ? '登録に失敗しました。時間をおいて再度お試しください🙏'
            : [
                '予定を登録しました✅',
                `📅 ${parsed.event_date.slice(5).replace('-', '/')} ${parsed.start_time}–${parsed.end_time}`,
                `📝 ${parsed.title}（担当: ${staff.full_name}）`,
                '明朝のダイジェストで全員に共有されます。',
              ].join('\n')
          if (error) console.error('LINE webhook: event insert failed', error)
        }
        if (event.replyToken) {
          await lineReply(event.replyToken, [{ type: 'text', text: reply }], accessToken)
            .catch(e => console.error('LINE webhook: reply failed', e))
        }
        continue
      }
    }

    let groupName: string | null = null
    if (isGroup && groupId) {
      if (sourceType === 'group') await ensureLineGroup(admin, groupId, accessToken)

      // 社内の通知専用グループの発言は、受信トレイにもタスク判定にも入れない
      if (groupId === process.env.LINE_NOTIFY_GROUP_ID) continue

      const { data: group } = await admin
        .from('line_groups')
        .select('group_name')
        .eq('line_group_id', groupId)
        .maybeSingle()
      groupName = group?.group_name ?? null

      if (userId) {
        const { data: staff } = await admin
          .from('profiles')
          .select('id, full_name')
          .eq('line_user_id', userId)
          .maybeSingle()

        if (staff) {
          // 社内メンバーがグループ内で発言した = そのグループの未返信は対応済みとみなす
          // （個々のメッセージ単位で「誰への返信か」までは判定しない、ざっくりした解消判定）
          const { error } = await admin.from('messages')
            .update({ needs_reply: false })
            .eq('line_group_id', groupId)
            .eq('needs_reply', true)
          if (error) console.error('LINE webhook: group reply-clear failed', error)

          if (event.message.type === 'text') {
            await maybeCreateTaskDraft(admin, {
              groupName, senderName: staff.full_name, text, sourceMessageId: null,
            })
          }
          continue
        }
      }
    }

    if (userId) {
      // 顧客マスタに line_user_id が登録されていれば社名・担当者名を紐づける
      const { data: customer } = await admin
        .from('customers')
        .select('company_name, customer_contacts(name, is_primary)')
        .eq('line_user_id', userId)
        .maybeSingle()

      if (customer) {
        companyName = customer.company_name
        const contacts = customer.customer_contacts as { name: string; is_primary: boolean }[] | null
        senderName = contacts?.find(c => c.is_primary)?.name ?? senderName
      }

      if (senderName === 'LINE ユーザー') {
        const profile = sourceType === 'group'
          ? await getLineGroupMemberProfile(groupId!, userId, accessToken)
          : await getLineProfile(userId, accessToken)
        if (profile) senderName = profile.displayName
      }
    }

    if (isGroup && groupId && !companyName) companyName = groupName

    // 一次返信の自動化: 既存の公式LINE(@388rsdlz)の個人トークで、
    //  (a) 初めての連絡、または (b) LINEメニューから届く定型文（アンケート案内）のとき、受付メッセージを自動返信する。
    //  同じ人が短時間に続けて押しても重複して返さない（直近10分に定型文の受信があれば返さない）。
    let shouldAutoReply = false
    if (!channel.account && !isGroup && userId && event.replyToken) {
      const isTemplate = event.message.type === 'text' && text.trim().startsWith(TEMPLATE_PHRASE)
      const { count: totalCount } = await admin
        .from('messages')
        .select('id', { count: 'exact', head: true })
        .eq('line_user_id', userId)
        .eq('channel', 'line')
      if (totalCount === 0) {
        shouldAutoReply = true
      } else if (isTemplate) {
        const since = new Date(Date.now() - 10 * 60 * 1000).toISOString()
        const { count: recentCount } = await admin
          .from('messages')
          .select('id', { count: 'exact', head: true })
          .eq('line_user_id', userId)
          .eq('channel', 'line')
          .gte('received_at', since)
          .like('body', `${TEMPLATE_PHRASE}%`)
        shouldAutoReply = recentCount === 0
      }
    }

    const { data: inserted, error } = await admin.from('messages').insert({
      channel:       'line',
      sender_name:   senderName,
      company_name:  companyName,
      body:          text,
      line_user_id:  userId,
      source_type:   sourceType,
      line_group_id: groupId,
      needs_reply:   true,
      received_at:   event.timestamp ? new Date(event.timestamp).toISOString() : new Date().toISOString(),
      // 既存の公式LINEでは付けない（マイグレーション前でも従来どおり動くようにするため）
      ...(channel.account ? { line_account: channel.account } : {}),
    }).select('id').single()
    if (error) console.error('LINE webhook: insert failed', error)

    if (shouldAutoReply && event.replyToken) {
      await lineReply(event.replyToken, [{ type: 'text', text: FIRST_CONTACT_REPLY }], accessToken)
        .catch(e => console.error('LINE webhook: first-contact reply failed', e))
    }

    // お客様からの連絡を、社内の通知専用グループに知らせる。
    // 対象は既存の公式LINE(@388rsdlz)。補助金の窓口も対象にするときは LINE_NOTIFY_INCLUDE_HOJOKIN=1。
    if (!channel.account || process.env.LINE_NOTIFY_INCLUDE_HOJOKIN === '1') {
      await notifyStaffGroup([
        '【LINE新着】お客様から連絡がありました',
        `送信者: ${companyName ? `${companyName} ${senderName}` : senderName}`,
        `内容: ${text.length > 80 ? `${text.slice(0, 80)}…` : text}`,
      ].join('\n'))
    }

    // グループの画像・ファイルは、本体を保存して、会話ログから開けるようにする
    if (isGroup && groupId && inserted?.id && (event.message.type === 'image' || event.message.type === 'file')) {
      await saveLineAttachment(admin, {
        messageRowId: inserted.id as string,
        groupId,
        lineMessageId: event.message.id,
        kind: event.message.type,
        fileName: event.message.fileName,
        declaredSize: event.message.fileSize,
        accessToken,
      })
    }

    if (isGroup && groupId && event.message.type === 'text') {
      await maybeCreateTaskDraft(admin, {
        groupName, senderName, text, sourceMessageId: inserted?.id ?? null,
      })
    }
  }

  return NextResponse.json({ ok: true })
}
