-- スケジュールの繰り返し予定。まとめて登録した予定に同じ series_id を付ける
alter table public.events add column if not exists series_id uuid;
create index if not exists events_series_id_idx on public.events (series_id) where series_id is not null;
-- 予定の参加メンバー（担当者のほかに参加する人）
alter table public.events add column if not exists participant_ids uuid[] not null default '{}';
