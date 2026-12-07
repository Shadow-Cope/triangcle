-- Private Studio saves. Run AFTER supabase_schema.sql and supabase_gamepasses.sql.
-- Does not publish any drafts or change existing public maps. Safe to rerun.
create table if not exists public.studio_games (
  id text primary key,
  studio_id text not null,
  created_by uuid references auth.users(id) on delete set null,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  owner_name text not null default '',
  description text not null default '' check (char_length(description) <= 600),
  max_players integer not null default 12 check (max_players between 1 and 100),
  thumb text,
  icon text,
  map text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(created_by, studio_id)
);
create index if not exists studio_games_creator_idx on public.studio_games(created_by, updated_at desc);
alter table public.studio_games enable row level security;
drop policy if exists studio_games_read_own on public.studio_games;
create policy studio_games_read_own on public.studio_games for select to authenticated using (created_by = auth.uid());
drop policy if exists studio_games_insert_own on public.studio_games;
create policy studio_games_insert_own on public.studio_games for insert to authenticated with check (created_by = auth.uid());
drop policy if exists studio_games_update_own on public.studio_games;
create policy studio_games_update_own on public.studio_games for update to authenticated
  using (created_by = auth.uid()) with check (created_by = auth.uid());
drop policy if exists studio_games_delete_own on public.studio_games;
create policy studio_games_delete_own on public.studio_games for delete to authenticated
  using (created_by = auth.uid() and not exists(select 1 from public.custom_games g where g.id = studio_games.id));
revoke all on public.studio_games from anon, authenticated;
grant select, insert, update, delete on public.studio_games to authenticated;
-- Anonymous reads see zero rows under RLS, including policy subqueries on passes.
grant select on public.studio_games to anon;

create or replace function public.studio_game_identity()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.id <> old.id or new.studio_id <> old.studio_id or (new.created_by is distinct from old.created_by and new.created_by is not null) then
    raise exception 'immutable_studio_game_identity';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists studio_game_identity on public.studio_games;
create trigger studio_game_identity before update on public.studio_games
  for each row execute function public.studio_game_identity();
revoke all on function public.studio_game_identity() from public, anon, authenticated;

-- Seed published games, preserving their IDs and all existing pass purchases.
insert into public.studio_games(id, studio_id, created_by, name, owner_name, description, max_players, thumb, icon, map, created_at, updated_at)
select id, 's' || substring(id from 2), created_by, left(coalesce(nullif(btrim(name), ''), 'Untitled game'), 40),
  coalesce(owner_name, ''), left(coalesce(description, ''), 600), greatest(1, least(100, max_players)), thumb, icon, map, created_at, updated_at
from public.custom_games
on conflict(id) do nothing;

-- New publishes from older clients also get a private project entry. Republish
-- never overwrites a newer private draft with an older public map.
create or replace function public.studio_project_after_publish()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists(select 1 from public.studio_games where id = new.id and created_by <> new.created_by) then
    raise exception 'project_owner_mismatch';
  end if;
  if new.created_by is not null then
    insert into public.studio_games(id, studio_id, created_by, name, owner_name, description, max_players, thumb, icon, map)
    values(new.id, 's' || substring(new.id from 2), new.created_by, left(new.name, 40), coalesce(new.owner_name, ''),
      left(coalesce(new.description, ''), 600), greatest(1, least(100, new.max_players)), new.thumb, new.icon, new.map)
    on conflict(id) do nothing;
  end if;
  return new;
end $$;
drop trigger if exists studio_project_after_publish on public.custom_games;
create trigger studio_project_after_publish after insert or update on public.custom_games
  for each row execute function public.studio_project_after_publish();
revoke all on function public.studio_project_after_publish() from public, anon, authenticated;

-- Details can be changed from Create before publication. For published games,
-- public details update together; the private map stays separate until Publish.
create or replace function public.update_studio_game_details(p_id text, p_name text, p_owner_name text,
  p_description text, p_max_players integer, p_icon text default null)
returns jsonb language plpgsql set search_path = public as $$
declare v public.studio_games;
begin
  if auth.uid() is null then raise exception 'not_logged_in'; end if;
  update public.studio_games set name = btrim(p_name), owner_name = p_owner_name, description = p_description,
    max_players = p_max_players, icon = coalesce(p_icon, icon)
    where id = p_id and created_by = auth.uid() returning * into v;
  if v.id is null then raise exception 'game_not_owned'; end if;
  -- Private drafts can always be renamed; public details need Alpha Publisher.
  if exists(select 1 from public.custom_games where id = p_id) then
    if not public.can_publish() then raise exception 'alpha_publisher_required'; end if;
    update public.custom_games set name = v.name, owner_name = v.owner_name, description = v.description,
      max_players = v.max_players, icon = v.icon, updated_at = now()
      where id = p_id and created_by = auth.uid();
  end if;
  return to_jsonb(v) - 'map';
end $$;
revoke all on function public.update_studio_game_details(text, text, text, text, integer, text) from public, anon, authenticated;
grant execute on function public.update_studio_game_details(text, text, text, text, integer, text) to authenticated;

-- Passes can be prepared on a private draft using the same permanent game ID.
-- A live purchase still requires a public custom_games row (buy_gamepass checks it).
alter table public.gamepasses drop constraint if exists gamepasses_game_id_fkey;
alter table public.gamepasses add constraint gamepasses_game_id_fkey
  foreign key(game_id) references public.studio_games(id) on delete cascade;
drop policy if exists gamepasses_read on public.gamepasses;
create policy gamepasses_read on public.gamepasses for select using (
  exists(select 1 from public.custom_games g where g.id = game_id)
  or exists(select 1 from public.studio_games s where s.id = game_id and s.created_by = auth.uid())
);
drop policy if exists gamepasses_create_own on public.gamepasses;
create policy gamepasses_create_own on public.gamepasses for insert to authenticated
  with check(exists(select 1 from public.studio_games s where s.id = game_id and s.created_by = auth.uid()));
drop policy if exists gamepasses_update_own on public.gamepasses;
create policy gamepasses_update_own on public.gamepasses for update to authenticated
  using(exists(select 1 from public.studio_games s where s.id = game_id and s.created_by = auth.uid()))
  with check(exists(select 1 from public.studio_games s where s.id = game_id and s.created_by = auth.uid()));
