-- Run after supabase_server_runtime.sql. Keeps ServerScriptService contents
-- private, including folders, nested LocalScripts, and non-script instances.
begin;
-- Fail before changing functions or maps if the base runtime migration is absent.
do $$
begin
  if to_regclass('private.game_runtime_sources') is null or
     to_regprocedure('public.runtime_secure_publish()') is null or
     to_regprocedure('public.game_runtime_load(text)') is null then
    raise exception 'Server runtime setup is missing. Run supabase_server_runtime.sql first, then run supabase_studio_services.sql.'
      using hint='Run the complete SQL files in the Supabase SQL Editor, in that order.';
  end if;
end $$;

create or replace function public.runtime_visible_value(v jsonb, hidden text[])
returns jsonb language plpgsql immutable set search_path=pg_catalog,public as $$
declare result jsonb; k text; item jsonb;
begin
  if jsonb_typeof(v)='array' then
    result:='[]';
    for item in select value from jsonb_array_elements(v) loop
      if coalesce(item->>'id'=any(hidden),false) or
         (jsonb_typeof(item)='array' and coalesce(item->>16=any(hidden),false)) then continue; end if;
      result:=result||jsonb_build_array(public.runtime_visible_value(item,hidden));
    end loop;
    return result;
  elsif jsonb_typeof(v)='object' then
    result:='{}';
    for k,item in select * from jsonb_each(v) loop
      if v->>'class'='Script' and k in ('code','blocks','vars') then continue; end if;
      if k='hierarchy' and jsonb_typeof(item)='object' then item:=item-hidden; end if;
      result:=result||jsonb_build_object(k,public.runtime_visible_value(item,hidden));
    end loop;
    return result;
  end if;
  return v;
end $$;

create or replace function public.runtime_public_map(v jsonb)
returns jsonb language plpgsql immutable set search_path=pg_catalog,public as $$
declare hidden text[];
begin
  with recursive private_ids(id) as (
    select 'serverScriptService'::text
    union
    select h.key from private_ids p join jsonb_each_text(
      case when jsonb_typeof(v->'hierarchy')='object' then v->'hierarchy' else '{}'::jsonb end
    ) h on h.value=p.id
  ) select array_agg(id) into hidden from private_ids;
  return public.runtime_visible_value(v,hidden);
end $$;

-- Rebuild public downloads from the preserved originals, without publishing the
-- sanitized result back over those originals. This transaction is repeatable.
-- A previous/manual installation can have the runtime functions but no trigger.
-- Restore it rather than silently leaving future publications unprotected.
do $$
begin
  if not exists(select 1 from pg_trigger where tgrelid='public.custom_games'::regclass
                and tgname='runtime_secure_publish' and not tgisinternal) then
    create trigger runtime_secure_publish before insert or update of map on public.custom_games
    for each row execute function public.runtime_secure_publish();
  end if;
end $$;
alter table public.custom_games disable trigger runtime_secure_publish;
update public.custom_games g set map=(public.runtime_public_map(s.map)||'{"serverRuntime":true}'::jsonb)::text
from private.game_runtime_sources s where s.game_id=g.id;
alter table public.custom_games enable trigger runtime_secure_publish;
commit;
