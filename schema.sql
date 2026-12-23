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

-- お気に入り選手（1人につき100人まで）
create table if not exists public.favorites (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  racer_no    text not null,
  created_at  timestamptz not null default now(),
  unique (user_id, racer_no)
);

alter table public.favorites enable row level security;

drop policy if exists "favorites_select_own" on public.favorites;
drop policy if exists "favorites_insert_own" on public.favorites;
drop policy if exists "favorites_delete_own" on public.favorites;

create policy "favorites_select_own" on public.favorites
  for select using (user_id = auth.uid());
create policy "favorites_insert_own" on public.favorites
  for insert with check (user_id = auth.uid());
create policy "favorites_delete_own" on public.favorites
  for delete using (user_id = auth.uid());

grant select, insert, delete on public.favorites to authenticated;

create or replace function public.favorites_limit() returns trigger
language plpgsql as $$
begin
  if (select count(*) from public.favorites where user_id = new.user_id) >= 100 then
    raise exception 'お気に入りの上限（100人）に達しています';
  end if;
  return new;
end $$;

drop trigger if exists favorites_limit_trg on public.favorites;
create trigger favorites_limit_trg before insert on public.favorites
  for each row execute function public.favorites_limit();

-- エアー予想
create table if not exists public.predictions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  race_date   date not null,
  venue       text not null,
  race_no     int  not null check (race_no between 1 and 12),
  bets        jsonb not null default '[]'::jsonb,
  result      text,
  payouts     jsonb not null default '{}'::jsonb,
  memo        text,
  created_at  timestamptz not null default now()
);

create index if not exists predictions_user_date_idx on public.predictions (user_id, race_date desc);

alter table public.predictions enable row level security;

drop policy if exists "predictions_select_own" on public.predictions;
drop policy if exists "predictions_insert_own" on public.predictions;
drop policy if exists "predictions_update_own" on public.predictions;
drop policy if exists "predictions_delete_own" on public.predictions;

create policy "predictions_select_own" on public.predictions
  for select using (user_id = auth.uid());
create policy "predictions_insert_own" on public.predictions
  for insert with check (user_id = auth.uid());
create policy "predictions_update_own" on public.predictions
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "predictions_delete_own" on public.predictions
  for delete using (user_id = auth.uid());

grant select, insert, update, delete on public.predictions to authenticated;
