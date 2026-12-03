// Webフォームの問い合わせを「どこから来たか」に分類する（サーバー・画面の両方で使う）

export type InquiryChannel = 'direct' | 'search' | 'ai' | 'sns' | 'ad' | 'referral' | 'internal'

export const CHANNEL_LABEL: Record<InquiryChannel, string> = {
  direct: '直接・不明',
  search: '検索',
  ai: 'AI検索',
  sns: 'SNS',
  ad: '広告',
  referral: '他サイト経由',
  internal: 'サイト内',
}

const SEARCH_HOSTS = /(^|\.)(google|yahoo|bing|duckduckgo|baidu|ecosia|naver)\./i
const AI_HOSTS = /(chatgpt\.com|chat\.openai\.com|openai\.com|perplexity\.ai|gemini\.google\.com|copilot\.microsoft\.com|claude\.ai|you\.com|phind\.com)/i
const SNS_HOSTS = /(facebook\.com|instagram\.com|(^|\.)x\.com|twitter\.com|t\.co|line\.me|youtube\.com|tiktok\.com|linkedin\.com|note\.com)/i

function hostOf(value: string): string | null {
  const m = value.match(/https?:\/\/([^/\s?#]+)/i)
  return m?.[1] ? m[1].toLowerCase() : null
}

// 「直前: なし / 最初の流入元: 直接またはなし」のような、メール本文の書式にも対応する
export function classifyInquiryChannel(input: {
  referrer?: string | null
  utm?: string | null
  landing?: string | null
}): InquiryChannel {
  const utm = (input.utm ?? '').trim()
  const referrer = (input.referrer ?? '').trim()

  if (utm && !/^(なし|none|-)$/i.test(utm)) {
    if (/(cpc|ppc|paid|display|banner|ad)/i.test(utm)) return 'ad'
    if (/(social|sns|facebook|instagram|twitter|x\b|line)/i.test(utm)) return 'sns'
    if (/(mail|email|newsletter)/i.test(utm)) return 'referral'
    if (/(chatgpt|perplexity|gemini|claude|copilot)/i.test(utm)) return 'ai'
  }

  const host = hostOf(referrer)
  if (!host) return 'direct'
  if (host.endsWith('salud-web.jp')) {
    // 最初の流入元が自サイトだけの場合は「サイト内」。流入元の判別は、最初の参照元（referrer 文字列の後半）にも出るため下で拾う
    const all = referrer.match(/https?:\/\/[^/\s?#]+/gi) ?? []
    for (const u of all) {
      const h = hostOf(u)
      if (!h || h.endsWith('salud-web.jp')) continue
      if (AI_HOSTS.test(h)) return 'ai'
      if (SEARCH_HOSTS.test(h)) return 'search'
      if (SNS_HOSTS.test(h)) return 'sns'
      return 'referral'
    }
    return 'internal'
  }
  if (AI_HOSTS.test(host)) return 'ai'
  if (SEARCH_HOSTS.test(host)) return 'search'
  if (SNS_HOSTS.test(host)) return 'sns'
  return 'referral'
}
