-- =====================================================================
-- Game favorites
--
-- Run this ONCE in the Supabase SQL editor after supabase_publish.sql.
-- Each signed-in player can star games; guests still get local favorites.
-- =====================================================================
begin;

create table if not exists public.game_favorites (
  user_id    uuid not null references auth.users(id) on delete cascade,
  game_id    text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, game_id)
);

create index if not exists game_favorites_user_idx on public.game_favorites (user_id, created_at desc);

alter table public.game_favorites enable row level security;

drop policy if exists game_favorites_read on public.game_favorites;
create policy game_favorites_read on public.game_favorites for select to authenticated
  using (user_id = auth.uid());

drop policy if exists game_favorites_insert_own on public.game_favorites;
create policy game_favorites_insert_own on public.game_favorites for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists game_favorites_delete_own on public.game_favorites;
create policy game_favorites_delete_own on public.game_favorites for delete to authenticated
  using (user_id = auth.uid());

grant select, insert, delete on public.game_favorites to authenticated;

commit;
