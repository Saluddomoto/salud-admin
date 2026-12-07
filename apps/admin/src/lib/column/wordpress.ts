// salud-web.jp（WordPress）への下書き保存。アプリケーションパスワードで REST API を呼ぶ。
// 公開は絶対にしない（status は常に 'draft'）。公開は人が確認してから行う。

const WP_BASE = 'https://salud-web.jp/wp-json/wp/v2'
const COLUMN_CATEGORY_ID = 19 // 補助金コラム
// 補助金コラムの子カテゴリ（ブログ一覧の「補助金別」ボタンとカードのラベルに使う）。2026-11-05 作成
const SUBSIDY_CATEGORY_IDS: Record<string, number> = {
  jizokuka: 135, // 持続化補助金
  shoryokuka: 136, // 省力化投資補助金
  shinmono: 137, // 新事業進出・ものづくり商業サービス補助金
}
// サイト側のWAFが「User-Agent なし/プログラム由来」のアクセスを弾くことがあるため、通常のブラウザ相当を名乗る
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 SaludAdmin'

function authHeader(): string {
  const user = process.env.WP_USER
  const pass = process.env.WP_APP_PASSWORD
  if (!user || !pass) throw new Error('WP_USER / WP_APP_PASSWORD が未設定です')
  return 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64')
}

/** 公開済みコラムのタイトル一覧（認証不要）。重複する切り口を避けるために使う。下書き分は column_drafts 側で補う */
export async function fetchColumnTitles(): Promise<string[]> {
  const url = `${WP_BASE}/posts?categories=${COLUMN_CATEGORY_ID}&per_page=100&_fields=title`
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } })
  if (!res.ok) throw new Error(`WordPress 記事一覧の取得に失敗しました (${res.status}) ${(await res.text()).replace(/\s+/g, ' ').slice(0, 160)}`)
  const rows = (await res.json()) as { title: { rendered: string } }[]
  return rows.map(r => r.title.rendered.replace(/&amp;/g, '&').replace(/&#\d+;/g, ''))
}

/** 補助金コラムの「下書き」一覧(ゴミ箱は含まない。【架空サンプル】は除く)。ストック上限の判定とLINE通知に使う */
export async function listColumnDrafts(): Promise<{ id: number; title: string; editUrl: string }[]> {
  // 古い結果(キャッシュ)を拾わないよう、毎回URLを変え、キャッシュも使わない
  const url = `${WP_BASE}/posts?status=draft&categories=${COLUMN_CATEGORY_ID}&per_page=100&_fields=id,title&_=${Date.now()}`
  const res = await fetch(url, { cache: 'no-store', headers: { Authorization: authHeader(), 'User-Agent': UA, Accept: 'application/json', 'Cache-Control': 'no-cache' } })
  if (!res.ok) throw new Error(`WordPress 下書き一覧の取得に失敗しました (${res.status}) ${(await res.text()).replace(/\s+/g, ' ').slice(0, 160)}`)
  const rows = (await res.json()) as { id: number; title: { rendered: string } }[]
  return rows
    .filter(r => !r.title.rendered.includes('架空サンプル'))
    .map(r => ({
      id: r.id,
      title: r.title.rendered.replace(/&amp;/g, '&').replace(/&#\d+;/g, ''),
      editUrl: `https://salud-web.jp/wp-admin/post.php?post=${r.id}&action=edit`,
    }))
}

/** 補助金コラムの「下書き」の件数 */
export async function countColumnDrafts(): Promise<number> {
  return (await listColumnDrafts()).length
}

/** 画像をメディアに保存して、メディアIDを返す */
export async function uploadMedia(params: { buffer: Buffer; filename: string; alt: string }): Promise<number> {
  const res = await fetch(`${WP_BASE}/media`, {
    method: 'POST',
    headers: {
      Authorization: authHeader(),
      'Content-Type': 'image/png',
      'Content-Disposition': `attachment; filename="${params.filename}"`,
      'User-Agent': UA,
      Accept: 'application/json',
    },
    body: new Uint8Array(params.buffer),
  })
  if (!res.ok) throw new Error(`WordPress 画像の保存に失敗しました (${res.status}) ${(await res.text()).replace(/\s+/g, ' ').slice(0, 160)}`)
  const media = (await res.json()) as { id: number }
  // 画像の説明文（alt）
  await fetch(`${WP_BASE}/media/${media.id}`, {
    method: 'POST',
    headers: { Authorization: authHeader(), 'Content-Type': 'application/json', 'User-Agent': UA },
    body: JSON.stringify({ alt_text: params.alt }),
  }).catch(() => undefined)
  return media.id
}

export async function createDraftPost(params: {
  title: string
  slug: string
  excerpt: string
  html: string
  featuredMediaId?: number
  /** column_topics.subsidy / COLUMN_SUBSIDIES の key。対応する子カテゴリも付ける */
  subsidyKey?: string
}): Promise<{ id: number; editUrl: string }> {
  const res = await fetch(`${WP_BASE}/posts`, {
    method: 'POST',
    headers: { Authorization: authHeader(), 'Content-Type': 'application/json', 'User-Agent': UA, Accept: 'application/json' },
    body: JSON.stringify({
      title: params.title,
      slug: params.slug,
      excerpt: params.excerpt,
      content: params.html,
      status: 'draft',
      categories: [COLUMN_CATEGORY_ID, ...(params.subsidyKey && SUBSIDY_CATEGORY_IDS[params.subsidyKey] ? [SUBSIDY_CATEGORY_IDS[params.subsidyKey]!] : [])],
      ...(params.featuredMediaId ? { featured_media: params.featuredMediaId } : {}),
    }),
  })
  if (!res.ok) {
    const body = (await res.text()).slice(0, 200)
    let diag = ''
    if (res.status === 401 || res.status === 403) {
      // 認証が通っているかの切り分け（本文は出さず、状態とコードだけ）
      const me = await fetch(`${WP_BASE}/users/me?_fields=id,name`, {
        headers: { Authorization: authHeader(), 'User-Agent': UA, Accept: 'application/json' },
      }).catch(() => null)
      const meText = me ? (await me.text()).replace(/\s+/g, ' ') : ''
      const code = meText.match(/"code":"([a-z_]+)"/)?.[1] ?? ''
      diag = ` [users/me: ${me?.status ?? 'fetch失敗'} ${code} user=${process.env.WP_USER} pwlen=${(process.env.WP_APP_PASSWORD ?? '').length}]`
    }
    throw new Error(`WordPress 下書きの作成に失敗しました (${res.status}) ${body}${diag}`)
  }
  const post = (await res.json()) as { id: number }
  return { id: post.id, editUrl: `https://salud-web.jp/wp-admin/post.php?post=${post.id}&action=edit` }
}
