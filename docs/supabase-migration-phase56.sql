-- ================================================================
-- Phase 56 マイグレーション — Webフォームの問い合わせ＋流入情報の保存
-- salud-web.jp の Contact Form 7（代理店募集LP・フィジカルAI補助金LP・お問い合わせ）の送信内容を、
-- 流入情報（最初に開いたページ・参照元・UTM・検索語・閲覧ページ）つきで保存し、
-- 「何経由で何件来たか」を管理画面（/inquiries）で集計できるようにする。
-- 書き込みは WordPress → /api/inquiries/ingest（合言葉つき）のみ。画面からは閲覧のみ。
-- ================================================================

CREATE TABLE public.web_inquiries (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  received_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  form_id       INTEGER,                -- Contact Form 7 のフォームID（1859=代理店募集LP など）
  form_title    TEXT,
  page_url      TEXT,                   -- 送信ページ

  company_name  TEXT,
  contact_person TEXT,
  email         TEXT,
  phone         TEXT,
  business      TEXT,                   -- 取り扱い商材・主なお客様
  message       TEXT,                   -- ご相談内容

  landing       TEXT,                   -- 最初に開いたページ
  referrer      TEXT,                   -- 直前のページ・参照元
  utm           TEXT,                   -- 広告・UTM
  search_terms  TEXT,                   -- 検索エンジン経由の検索語
  pages_viewed  TEXT,                   -- 閲覧したページ（時刻 ページ）
  channel       TEXT        NOT NULL DEFAULT 'direct', -- direct | search | ai | sns | ad | referral | internal（サーバー側で判定）

  note          TEXT,                   -- 社内メモ
  raw           JSONB,                  -- 受信した全項目（項目の追加・変更に備えて保存）
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX web_inquiries_received_at_idx ON public.web_inquiries (received_at DESC);
CREATE INDEX web_inquiries_form_id_idx ON public.web_inquiries (form_id);

ALTER TABLE public.web_inquiries ENABLE ROW LEVEL SECURITY;

-- ログインしていれば閲覧・メモ更新ができる。追加はサービスロール（API）のみ（ポリシーなし＝画面からは追加不可）
CREATE POLICY "web_inquiries: authenticated read"
  ON public.web_inquiries FOR SELECT
  USING (auth.uid() IS NOT NULL);

CREATE POLICY "web_inquiries: authenticated update"
  ON public.web_inquiries FOR UPDATE
  USING (auth.uid() IS NOT NULL);
