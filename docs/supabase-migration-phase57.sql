-- phase57: 貸借対照表の残高(月末時点)。堂本さん本人だけが読み書きできる
create table if not exists public.monthly_bs (
  month      date not null,
  code       text not null,
  name       text not null,
  amount     numeric not null,
  updated_at timestamptz not null default now(),
  primary key (month, code)
);

alter table public.monthly_bs enable row level security;

create policy "monthly_bs: owner only" on public.monthly_bs
  for all
  using (auth.uid() = '488407d5-a0d2-4c49-a4ac-93fac2bbaab8'::uuid)
  with check (auth.uid() = '488407d5-a0d2-4c49-a4ac-93fac2bbaab8'::uuid);
