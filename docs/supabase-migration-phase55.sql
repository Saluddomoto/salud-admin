-- ================================================================
-- Phase 55 マイグレーション — 月末MTG後の整理（AI）の保存先
-- 月末MTGの議事録と、その月の役員月報をふまえて、AIが作った
-- 「分析・決定事項・課題・タスク候補」を月ごとに1件保存する。
-- 生成・上書きはAPIルート(service role)。役員 or admin のみ読める。
-- タスク候補を「タスク管理に追加済み」にした印を付けるため、役員のみ更新も可。
-- ================================================================
CREATE TABLE IF NOT EXISTS public.monthly_mtg_wrapups (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  period       DATE        NOT NULL UNIQUE,
  overview     TEXT,
  decisions    JSONB       NOT NULL DEFAULT '[]'::jsonb,
  issues       JSONB       NOT NULL DEFAULT '[]'::jsonb,
  tasks        JSONB       NOT NULL DEFAULT '[]'::jsonb,
  sources      JSONB       NOT NULL DEFAULT '[]'::jsonb,
  generated_by UUID        REFERENCES public.profiles(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.monthly_mtg_wrapups ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "monthly_mtg_wrapups: executives read" ON public.monthly_mtg_wrapups;
CREATE POLICY "monthly_mtg_wrapups: executives read" ON public.monthly_mtg_wrapups
  FOR SELECT USING (public.am_i_executive() OR public.get_my_role() = 'admin');
DROP POLICY IF EXISTS "monthly_mtg_wrapups: executives update" ON public.monthly_mtg_wrapups;
CREATE POLICY "monthly_mtg_wrapups: executives update" ON public.monthly_mtg_wrapups
  FOR UPDATE USING (public.am_i_executive() OR public.get_my_role() = 'admin')
  WITH CHECK (public.am_i_executive() OR public.get_my_role() = 'admin');
