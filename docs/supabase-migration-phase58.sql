-- 組織図。1行だけを持ち、配置と業務範囲をまとめて保存する。
-- 閲覧はログインしている全員、編集は堂本さんだけ。
create table if not exists public.org_chart (
  id int primary key default 1 check (id = 1),
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.org_chart enable row level security;

create policy org_chart_read on public.org_chart
  for select to authenticated using (true);

create policy org_chart_owner_write on public.org_chart
  for all to authenticated
  using (auth.uid() = '488407d5-a0d2-4c49-a4ac-93fac2bbaab8')
  with check (auth.uid() = '488407d5-a0d2-4c49-a4ac-93fac2bbaab8');
