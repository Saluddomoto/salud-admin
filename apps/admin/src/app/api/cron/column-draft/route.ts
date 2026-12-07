import { NextResponse } from 'next/server'
import { linePush } from '@salud/line'
import { createAdminClient } from '@/lib/supabase-admin'
import { COLUMN_SUBSIDIES } from '@/lib/column/subsidies'
import { generateColumn } from '@salud/ai'
import { listColumnDrafts, createDraftPost, fetchColumnTitles, uploadMedia } from '@/lib/column/wordpress'
import { renderEyecatch } from '@/lib/column/eyecatch'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300
// salud-web.jp が海外IPからのアクセスを拒否している場合があるため、実行場所を東京にする
export const preferredRegion = 'hnd1'

// 下書きのストック上限(WordPressの補助金コラムの下書き件数)。この件数に達したら、公開・整理されるまで新規作成を止める
const MAX_DRAFT_STOCK = 3

// 毎晩 21:00 JST に、補助金コラムを1本AIで書き、salud-web.jp に「下書き」で保存する。
// 公開はしない（人が確認してから公開）。保存できたらメンバーにLINEで通知する。
// 起動は Supabase pg_cron（他の cron と同じ方式）。
export async function GET(req: Request) {
  const cronSecret  = process.env.CRON_SECRET
  const accessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN
  if (!cronSecret || req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  if (!process.env.ANTHROPIC_API_KEY || !process.env.WP_USER || !process.env.WP_APP_PASSWORD) {
    return NextResponse.json({ error: 'ANTHROPIC_API_KEY / WP_USER / WP_APP_PASSWORD が未設定です' }, { status: 503 })
  }

  // 下書きのストックが上限に達していたら、新しい記事は作らない(確認・公開が追いつかないまま溜まるのを防ぐ)
  try {
    const draftList = await listColumnDrafts()
    const drafts = draftList.length
    if (drafts >= MAX_DRAFT_STOCK) {
      // 作らない代わりに、確認待ちの下書きをLINEで知らせる(管理者=堂本のみ)。毎晩届く
      let notified = 0
      if (accessToken) {
        const { data: members } = await createAdminClient()
          .from('profiles')
          .select('line_user_id')
          .not('line_user_id', 'is', null).eq('is_active', true).eq('role', 'admin')
        const text = [
          `📝 コラムの下書きが${drafts}件、確認待ちです`,
          `（上限${MAX_DRAFT_STOCK}件のため、公開・整理されるまで新しい記事は作りません）`,
          '',
          ...draftList.map((d, i) => `${i + 1}. ${d.title}\n${d.editUrl}`),
        ].join('\n')
        for (const m of members ?? []) {
          await linePush(m.line_user_id!, [{ type: 'text', text }], accessToken)
            .then(() => { notified += 1 })
            .catch(e => console.error('column-draft: stock reminder push failed', e))
        }
      }
      console.log('column-draft: stock reached', JSON.stringify(draftList.map(d => d.id)), 'notified', notified)
      return NextResponse.json({ ok: true, skipped: true, notified, draftIds: draftList.map(d => d.id), reason: `下書きが${drafts}件あり、上限(${MAX_DRAFT_STOCK}件)に達しているため作成しませんでした` })
    }
  } catch (e) {
    // 件数が分からないときは作らない(安全側)
    console.error('column-draft: draft count failed', e)
    return NextResponse.json({ error: e instanceof Error ? e.message : 'failed' }, { status: 500 })
  }

  const admin = createAdminClient()
  const today =new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)

  // テーマ候補リスト(column_topics)に未使用の先頭があれば、それを書く。無ければ従来どおり補助金を交互にしてAIに切り口を選ばせる
  const { data: nextTopic } = await admin
    .from('column_topics')
    .select('id, subsidy, topic')
    .eq('status', 'pending')
    .order('seq', { ascending: true })
    .limit(1)
    .maybeSingle()
  const topicSubsidy = nextTopic ? COLUMN_SUBSIDIES.find(s => s.key === nextTopic.subsidy) : undefined

  let subsidy = topicSubsidy
  if (!subsidy) {
    // 直近の下書きが少ない補助金を優先して、偏りを防ぐ
    const { data: recent } = await admin
      .from('column_drafts')
      .select('subsidy')
      .gte('created_at', new Date(Date.now() - 14 * 86400_000).toISOString())
    const counts = new Map<string, number>()
    for (const r of recent ?? []) counts.set(r.subsidy, (counts.get(r.subsidy) ?? 0) + 1)
    subsidy = [...COLUMN_SUBSIDIES].sort((a, b) => (counts.get(a.key) ?? 0) - (counts.get(b.key) ?? 0))[0]!
  }
  const topic = topicSubsidy ? nextTopic?.topic : undefined

  // 重複防止: 記事を作る「前」にテーマを確保(done)する。確保できなければ記事を作らず中止する。
  // (従来は記事作成後に更新しており、更新が失敗すると毎晩同じテーマで書いてしまった: 2026-10-31〜11-05に7本重複)
  let claimed = false
  if (topicSubsidy && nextTopic) {
    const { data: got, error: claimError } = await admin
      .from('column_topics')
      .update({ status: 'done', done_at: new Date().toISOString() })
      .eq('id', nextTopic.id)
      .eq('status', 'pending')
      .select('id')
    if (claimError || !got || got.length !== 1) {
      console.error('column-draft: topic claim failed', claimError)
      return NextResponse.json({ error: `テーマの確保に失敗したため、重複を避けて中止しました: ${claimError?.message ?? '対象行なし'}` }, { status: 500 })
    }
    claimed = true
  }
  let postCreated = false

  try {
    const [wpTitles, { data: history }] = await Promise.all([
      fetchColumnTitles(),
      admin.from('column_drafts').select('title'),
    ])
    const existingTitles = [...new Set([...wpTitles, ...(history ?? []).map(h => h.title)])]

    const article = await generateColumn({ subsidy, existingTitles, today, topic })
    // アイキャッチ画像（失敗しても下書きは作る。通知で知らせる）
    let featuredMediaId: number | undefined
    let thumbError = ''
    try {
      const png = await renderEyecatch(article.thumb)
      featuredMediaId = await uploadMedia({ buffer: png, filename: `${article.slug}-eyecatch.png`, alt: article.title })
    } catch (e) {
      thumbError = e instanceof Error ? e.message : 'failed'
      console.error('column-draft: eyecatch failed', e)
    }

    const post = await createDraftPost({
      title: article.title,
      slug: article.slug,
      excerpt: article.metaDescription,
      html: article.html,
      featuredMediaId,
      subsidyKey: subsidy.key,
    })

    postCreated = true

    // テーマは確保済み(done)。ここでは作成した記事のIDを記録するだけ(失敗しても重複は起きない)
    let topicWarn = ''
    if (topicSubsidy && nextTopic) {
      for (let i = 0; i < 3; i++) {
        const { data: upd, error: topicError } = await admin
          .from('column_topics')
          .update({ wp_post_id: post.id })
          .eq('id', nextTopic.id)
          .select('id')
        if (!topicError && upd && upd.length === 1) { topicWarn = ''; break }
        topicWarn = topicError?.message ?? '更新対象の行がありませんでした'
        console.error('column-draft: topic update failed', topicWarn)
        await new Promise(r => setTimeout(r, 1000))
      }
    }

    const { error: insertError } = await admin.from('column_drafts').insert({
      subsidy: subsidy.key,
      title: article.title,
      wp_post_id: post.id,
      unsure: article.unsure,
    })
    if (insertError) console.error('column-draft: history insert failed', insertError)

    // 通知（ダイジェストと同じ宛先）
    let sent = 0
    if (accessToken) {
      const { data: members } = await admin
        .from('profiles')
        .select('line_user_id')
        .not('line_user_id', 'is', null).eq('is_active', true).eq('role', 'admin') // 下書きの確認は管理者(堂本)のみ
      const lines = [
        '📝 コラムの下書きができました',
        `【${subsidy.name}】`,
        topic ? `テーマ候補リストの記事です: ${topic}` : '',
        article.title,
        '',
        article.unsure.length
          ? [
              `⚠ 公開前に確認してほしい点（${article.unsure.length}件）`,
              '記事内では断定せず「要確認」と書いてあります。内容が合っているか見てください。',
              '',
              ...article.unsure.slice(0, 8).map((u, i) => `${i + 1}. ${u}`),
            ].join('\n')
          : '✅ 確認が必要な点: なし（念のため公開前に全体をご確認ください）',
        '',
        article.insight.keywords.length ? `🔎 狙うキーワード: ${article.insight.keywords.join(' / ')}` : '',
        article.insight.seo ? `📈 SEO予測(目安): ${article.insight.seo}` : '',
        article.insight.aio ? `🤖 AIO予測(目安): ${article.insight.aio}` : '',
        '',
        featuredMediaId ? '🖼 サムネイル: 自動で設定済み' : '🖼 サムネイル: 自動作成に失敗しました（手動で追加してください）',
        `編集・確認: ${post.editUrl}`,
        topicWarn ? `⚠ テーマ候補リストの更新に失敗しました(${topicWarn})。同じテーマが重複する恐れがあるので連絡してください。` : '',
      ]
      for (const m of members ?? []) {
        await linePush(m.line_user_id!, [{ type: 'text', text: lines.join('\n') }], accessToken)
          .then(() => { sent += 1 })
          .catch(e => console.error('column-draft: line push failed', e))
      }
    }

    return NextResponse.json({ ok: true, subsidy: subsidy.key, title: article.title, wpPostId: post.id, unsure: article.unsure.length, notified: sent, eyecatch: featuredMediaId ?? null, thumbError: thumbError || undefined })
  } catch (e) {
    console.error('column-draft: failed', e)
    // 記事ができる前に失敗した場合は、確保したテーマを未使用に戻す(翌晩やり直せるように)
    if (claimed && !postCreated && nextTopic) {
      await admin.from('column_topics').update({ status: 'pending', done_at: null }).eq('id', nextTopic.id).is('wp_post_id', null)
        .then(({ error }) => { if (error) console.error('column-draft: topic release failed', error) })
    }
    return NextResponse.json({ error: e instanceof Error ? e.message : 'failed' }, { status: 500 })
  }
}
