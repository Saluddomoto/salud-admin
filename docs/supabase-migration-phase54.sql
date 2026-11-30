-- ================================================================
-- Phase 54 マイグレーション — LINEグループの画像・ファイルの保存（スコアマン）
-- ・発言(messages)に、保存した画像・ファイルの場所・元の名前・種類・サイズを持たせる
-- ・非公開バケット line-attachments（1件20MBまで）。読めるのは社内スタッフだけ。
--   書き込みは、LINEの受信処理（サービスロール）からのみ。
-- ================================================================
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS attachment_path TEXT;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS attachment_name TEXT;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS attachment_kind TEXT;  -- 'image' | 'file'
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS attachment_size BIGINT;

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('line-attachments', 'line-attachments', false, 20971520)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "line-attachments: staff read" ON storage.objects;
CREATE POLICY "line-attachments: staff read" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'line-attachments' AND public.get_my_role() IS NOT NULL);
