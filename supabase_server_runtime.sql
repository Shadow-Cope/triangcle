-- Run after supabase_studio_drafts.sql and supabase_team_create.sql.
-- Publish keeps executable server sources private. Player map reads stay public.
begin;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table if not exists private.game_runtime_sources (
  game_id text primary key references public.custom_games(id) on delete cascade deferrable initially deferred,
  map jsonb not null,
  updated_at timestamptz not null default now()
);
alter table private.game_runtime_sources enable row level security;
revoke all on private.game_runtime_sources from public, anon, authenticated;

create or replace function public.runtime_public_map(v jsonb)
returns jsonb language plpgsql immutable set search_path = pg_catalog, public as $$
declare result jsonb; k text; item jsonb;
begin
  if jsonb_typeof(v) = 'array' then
    select coalesce(jsonb_agg(public.runtime_public_map(value)), '[]'::jsonb) into result from jsonb_array_elements(v);
    return result;
  elsif jsonb_typeof(v) = 'object' then
    result := '{}'::jsonb;
    for k,item in select * from jsonb_each(v) loop
      if v->>'class' = 'Script' and k in ('code','blocks','vars') then continue; end if;
      result := result || jsonb_build_object(k, public.runtime_public_map(item));
    end loop;
    return result;
  end if;
  return v;
end $$;

create or replace function public.runtime_secure_publish()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, private as $$
begin
  if tg_op = 'INSERT' or new.map is distinct from old.map then
    insert into private.game_runtime_sources(game_id,map) values(new.id,new.map::jsonb)
    on conflict(game_id) do update set map=excluded.map, updated_at=now();
    new.map := (public.runtime_public_map(new.map::jsonb) || '{"serverRuntime":true}'::jsonb)::text;
  end if;
  return new;
end $$;
drop trigger if exists runtime_secure_publish on public.custom_games;
-- Upgrade old maps before enabling the trigger. Re-running preserves originals.
insert into private.game_runtime_sources(game_id,map)
select id,map::jsonb from public.custom_games on conflict(game_id) do nothing;
update public.custom_games g set map=(public.runtime_public_map(s.map) || '{"serverRuntime":true}'::jsonb)::text
from private.game_runtime_sources s where s.game_id=g.id;
create trigger runtime_secure_publish before insert or update of map on public.custom_games
for each row execute function public.runtime_secure_publish();

-- Older publishers seed their private draft from the original, never the
-- sanitized player download. Existing newer drafts remain untouched.
create or replace function public.studio_project_after_publish()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, private as $$
begin
  if exists(select 1 from public.studio_games where id=new.id and created_by<>new.created_by) then raise exception 'project_owner_mismatch'; end if;
  if new.created_by is not null then
    insert into public.studio_games(id,studio_id,created_by,name,owner_name,description,max_players,thumb,icon,map)
    values(new.id,'s'||substring(new.id from 2),new.created_by,left(new.name,40),coalesce(new.owner_name,''),
      left(coalesce(new.description,''),600),greatest(1,least(100,new.max_players)),new.thumb,new.icon,
      coalesce((select map::text from private.game_runtime_sources where game_id=new.id),new.map))
    on conflict(id) do nothing;
  end if;
  return new;
end $$;

create or replace function public.game_runtime_load(p_game text)
returns jsonb language sql stable security definer set search_path = pg_catalog, public, private as $$
  select jsonb_build_object('map',s.map,'maxPlayers',g.max_players,'owner',g.created_by)
  from private.game_runtime_sources s join public.custom_games g on g.id=s.game_id where g.id=p_game;
$$;
revoke all on function public.game_runtime_load(text) from public, anon, authenticated;
grant execute on function public.game_runtime_load(text) to service_role;

create or replace function public.studio_runtime_source(p_game text)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public, private as $$
begin
  if not exists(select 1 from public.custom_games where id=p_game and created_by=auth.uid()) then
    raise exception 'game_not_owned';
  end if;
  return (select map from private.game_runtime_sources where game_id=p_game);
end $$;
revoke all on function public.studio_runtime_source(text) from public, anon;
grant execute on function public.studio_runtime_source(text) to authenticated;
revoke all on function public.runtime_secure_publish() from public, anon, authenticated;
commit;
