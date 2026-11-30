-- ================================================================
-- Phase 53 マイグレーション — LINEグループ記録「スコアマン」
-- ・グループごとのAI要約の保存先（書き込みはサーバーAPIのサービスロールのみ）
-- ・line_groups の顧客・案件の紐付けを、スタッフが更新できるようにする
-- ================================================================
CREATE TABLE IF NOT EXISTS public.line_group_summaries (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  line_group_id TEXT NOT NULL,
  period_from   TIMESTAMPTZ,
  period_to     TIMESTAMPTZ NOT NULL,
  message_count INT NOT NULL DEFAULT 0,
  overview      TEXT NOT NULL DEFAULT '',
  decisions     JSONB NOT NULL DEFAULT '[]'::jsonb,
  client_requests JSONB NOT NULL DEFAULT '[]'::jsonb,
  todos         JSONB NOT NULL DEFAULT '[]'::jsonb,
  generated_by  UUID REFERENCES public.profiles(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_line_group_summaries_group ON public.line_group_summaries (line_group_id, period_to DESC);
ALTER TABLE public.line_group_summaries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "line_group_summaries: staff+ read" ON public.line_group_summaries;
CREATE POLICY "line_group_summaries: staff+ read" ON public.line_group_summaries
  FOR SELECT USING (get_my_role() IS NOT NULL);

DROP POLICY IF EXISTS "line_groups: staff+ update" ON public.line_groups;
CREATE POLICY "line_groups: staff+ update" ON public.line_groups
  FOR UPDATE USING (get_my_role() = ANY (ARRAY['admin','manager','staff']))
  WITH CHECK (get_my_role() = ANY (ARRAY['admin','manager','staff']));
