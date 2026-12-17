-- 競艇道場：テーブルと RLS（何度実行しても大丈夫です）

create table if not exists public.races (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  race_date   date not null,
  venue       text not null,
  race_no     int  not null check (race_no between 1 and 12),
  grade       text not null default '一般',
  race_name   text,
  is_final    boolean not null default false,
  entries     jsonb not null default '[]'::jsonb,
  result      text,
  payout      int,
  memo        text,
  created_at  timestamptz not null default now()
);

create index if not exists races_user_date_idx on public.races (user_id, race_date desc);

alter table public.races enable row level security;

drop policy if exists "races_select_own" on public.races;
drop policy if exists "races_insert_own" on public.races;
drop policy if exists "races_update_own" on public.races;
drop policy if exists "races_delete_own" on public.races;

create policy "races_select_own" on public.races
  for select using (user_id = auth.uid());
create policy "races_insert_own" on public.races
  for insert with check (user_id = auth.uid());
create policy "races_update_own" on public.races
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "races_delete_own" on public.races
  for delete using (user_id = auth.uid());

grant select, insert, update, delete on public.races to authenticated;
