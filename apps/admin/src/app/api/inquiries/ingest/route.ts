import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase-admin'
import { classifyInquiryChannel } from '@/lib/inquiry-channel'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// salud-web.jp（WordPress / Contact Form 7）から、フォーム送信のたびに呼ばれる。
// 合言葉（INQUIRY_INGEST_SECRET）を x-ingest-secret ヘッダで受け取り、一致したときだけ保存する。
const MAX_BODY_BYTES = 64 * 1024

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

function str(v: unknown, max = 4000): string | null {
  if (v === null || v === undefined) return null
  const s = (Array.isArray(v) ? v.join(', ') : String(v)).trim()
  return s ? s.slice(0, max) : null
}

// フォームごとに項目名が違うため、項目名のパターンで拾う（拾えなかった項目も raw に残る）
function pick(fields: Record<string, unknown>, pattern: RegExp): string | null {
  for (const [k, v] of Object.entries(fields)) {
    if (pattern.test(k)) {
      const s = str(v)
      if (s) return s
    }
  }
  return null
}

export async function POST(req: Request) {
  // 環境変数の登録方法によっては末尾に改行が付くことがあるため、前後の空白は無視して比較する
  const secret = process.env.INQUIRY_INGEST_SECRET?.trim()
  const given = (req.headers.get('x-ingest-secret') ?? '').trim()
  if (!secret || !safeEqual(given, secret)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const text = await req.text()
  if (text.length > MAX_BODY_BYTES) return NextResponse.json({ error: 'too large' }, { status: 413 })

  let body: {
    form_id?: number
    form_title?: string
    page_url?: string
    fields?: Record<string, unknown>
    src?: { landing?: string; referrer?: string; utm?: string; search?: string; pages?: string }
  }
  try {
    body = JSON.parse(text)
  } catch {
    return NextResponse.json({ error: 'bad json' }, { status: 400 })
  }

  const fields = body.fields ?? {}
  const src = body.src ?? {}
  const referrer = str(src.referrer)
  const utm = str(src.utm)
  const landing = str(src.landing)

  const record = {
    form_id: Number.isFinite(Number(body.form_id)) ? Number(body.form_id) : null,
    form_title: str(body.form_title, 200),
    page_url: str(body.page_url, 500),
    company_name: pick(fields, /company|会社|corp/i),
    contact_person: pick(fields, /(^|[-_])name$|お名前|氏名/i),
    email: pick(fields, /e-?mail|メール/i),
    phone: pick(fields, /tel|phone|電話/i),
    business: pick(fields, /business|商材|product/i),
    // お問い合わせフォームは「business-content（事業内容）」と「textarea（ご相談内容）」があるため、事業内容を相談内容に取り違えない
    message: pick(fields, /message|相談|comment|textarea/i) ?? pick(fields, /^(?!.*business).*(content|内容)/i),
    landing,
    referrer,
    utm,
    search_terms: str(src.search, 500),
    pages_viewed: str(src.pages, 2000),
    channel: classifyInquiryChannel({ referrer, utm, landing }),
    raw: { fields, src },
  }

  const admin = createAdminClient()
  const { error } = await admin.from('web_inquiries').insert(record)
  if (error) {
    console.error('inquiries/ingest: insert failed', error)
    return NextResponse.json({ error: 'insert failed' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
