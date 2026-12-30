-- 栗原さん・和家さんは組織図のカードを移動して保存できる
create policy org_chart_member_move on public.org_chart
  for update to authenticated
  using (auth.uid() in ('df64943f-51dc-4a2f-835a-71a550feeab8', 'e3728f26-0ed5-49b7-b3d9-1dd82c768674'))
  with check (auth.uid() in ('df64943f-51dc-4a2f-835a-71a550feeab8', 'e3728f26-0ed5-49b7-b3d9-1dd82c768674'));
