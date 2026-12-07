-- Durable Team Create. Run after supabase_studio_drafts.sql and supabase_gamepasses.sql.
-- Idempotent. Drafts remain private and publishing remains an owner action.
create table if not exists public.studio_teams (
  id uuid primary key default gen_random_uuid(),
  game_id text not null unique references public.studio_games(id) on delete cascade,
  owner_id uuid not null references auth.users(id),
  invite_token uuid not null unique default gen_random_uuid(),
  document jsonb not null,
  revision bigint not null default 0,
  play jsonb,
  updated_at timestamptz not null default now()
);
create table if not exists public.studio_team_members (
  team_id uuid references public.studio_teams(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key(team_id,user_id)
);
create table if not exists public.studio_team_batches (
  team_id uuid references public.studio_teams(id) on delete cascade,
  batch_id uuid not null,
  user_id uuid not null references auth.users(id),
  rejected jsonb not null default '[]',
  created_at timestamptz not null default now(),
  primary key(team_id,batch_id)
);
create table if not exists public.studio_team_locks (
  team_id uuid references public.studio_teams(id) on delete cascade,
  node_id text not null,
  user_id uuid not null references auth.users(id),
  client_id text not null,
  expires_at timestamptz not null,
  primary key(team_id,node_id)
);
alter table public.studio_teams enable row level security;
alter table public.studio_team_members enable row level security;
alter table public.studio_team_batches enable row level security;
alter table public.studio_team_locks enable row level security;
revoke all on public.studio_teams, public.studio_team_members, public.studio_team_batches, public.studio_team_locks from anon, authenticated;

create or replace function public.studio_team_member(p_team uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select auth.uid() is not null and exists(select 1 from studio_team_members where team_id=p_team and user_id=auth.uid())
$$;
create or replace function public.studio_team_game_access(p_game text)
returns boolean language sql stable security definer set search_path=public as $$
  select auth.uid() is not null and exists(select 1 from studio_teams t join studio_team_members m on m.team_id=t.id where t.game_id=p_game and m.user_id=auth.uid())
$$;

-- A server materializer prevents a stale client's full snapshot from overwriting edits.
create or replace function public.studio_team_nodes(p_doc jsonb,p_kind text,p_parent text,p_depth integer default 0)
returns jsonb language plpgsql stable set search_path=public as $$
declare result jsonb := '[]'; n record; item jsonb;
begin
  if p_depth>64 then return result; end if;
  for n in select key,value from jsonb_each(p_doc->'nodes') where value->>'kind'=p_kind and value->>'parent'=p_parent order by (value->>'rank')::numeric,key loop
    item := n.value->'data' || jsonb_build_object('id',n.key);
    if p_kind in ('gui','replicatedStorage','workspaceScripts') then item := item || jsonb_build_object('children',studio_team_nodes(p_doc,p_kind,n.key,p_depth+1)); end if;
    result := result || jsonb_build_array(item);
  end loop;
  return result;
end $$;
create or replace function public.studio_team_map(p_doc jsonb)
returns jsonb language plpgsql stable set search_path=public as $$
declare result jsonb := p_doc->'world'; rows jsonb := '[]'; r record; row_data jsonb; k text; i integer;
begin
  for r in select key,value from jsonb_each(p_doc->'parts') order by (value->>'rank')::numeric,key loop
    row_data := '[]';
    for i in 0..15 loop row_data := row_data || jsonb_build_array(r.value->'data'->('v'||i)); end loop;
    rows := rows || jsonb_build_array(row_data || jsonb_build_array(r.key));
  end loop;
  result := result || jsonb_build_object('parts',rows);
  foreach k in array array['gui','replicatedStorage','workspaceScripts','containers','prompts','lights'] loop
    result := result || jsonb_build_object(k,studio_team_nodes(p_doc,k,''));
  end loop;
  return result;
end $$;

create or replace function public.studio_team_snapshot(p_team uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare t studio_teams; g studio_games; result jsonb;
begin
  if not studio_team_member(p_team) then raise exception 'team_access_denied'; end if;
  select * into t from studio_teams where id=p_team;
  select * into g from studio_games where id=t.game_id;
  result := jsonb_build_object('id',t.id,'game_id',t.game_id,'owner_id',t.owner_id,'studio_id',g.studio_id,
    'revision',t.revision,'document',t.document,'play',t.play,
    'published',exists(select 1 from custom_games where id=t.game_id),
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',m.user_id,'name',coalesce(p.username,'Player'),'owner',m.user_id=t.owner_id)) from studio_team_members m left join player_profiles p on p.id=m.user_id where m.team_id=t.id),'[]'),
    'locks',coalesce((select jsonb_agg(jsonb_build_object('id',l.node_id,'user_id',l.user_id,'client_id',l.client_id,'expires_at',l.expires_at,'name',coalesce(p.username,'Player'))) from studio_team_locks l left join player_profiles p on p.id=l.user_id where l.team_id=t.id and l.expires_at>now()),'[]'));
  if t.owner_id=auth.uid() then result:=result||jsonb_build_object('invite_token',t.invite_token); end if;
  return result;
end $$;

create or replace function public.studio_team_start(p_game text,p_document jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare t uuid;
begin
  if auth.uid() is null or not exists(select 1 from studio_games where id=p_game and created_by=auth.uid()) then raise exception 'game_not_owned'; end if;
  if jsonb_typeof(p_document->'parts') is distinct from 'object' or jsonb_typeof(p_document->'nodes') is distinct from 'object' or jsonb_typeof(p_document->'world') is distinct from 'object' or char_length(p_document::text)>20000000 then raise exception 'invalid_team_document'; end if;
  insert into studio_teams(game_id,owner_id,document) values(p_game,auth.uid(),p_document) on conflict(game_id) do nothing;
  select id into t from studio_teams where game_id=p_game;
  insert into studio_team_members values(t,auth.uid(),now()) on conflict do nothing;
  return studio_team_snapshot(t);
end $$;
create or replace function public.studio_team_join(p_token uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare t uuid;
begin
  if auth.uid() is null then raise exception 'not_logged_in'; end if;
  select id into t from studio_teams where invite_token=p_token;
  if t is null then raise exception 'invite_not_found'; end if;
  insert into studio_team_members values(t,auth.uid(),now()) on conflict do nothing;
  return studio_team_snapshot(t);
end $$;
create or replace function public.studio_team_list()
returns jsonb language sql stable security definer set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'game_id',t.game_id,'studio_id',g.studio_id,'name',g.name,'owner_id',t.owner_id,'updated_at',t.updated_at,'thumb',g.thumb) order by t.updated_at desc),'[]')
  from studio_teams t join studio_team_members m on m.team_id=t.id join studio_games g on g.id=t.game_id where m.user_id=auth.uid()
$$;

create or replace function public.studio_team_sync(p_team uuid,p_batch uuid default null,p_ops jsonb default '[]')
returns jsonb language plpgsql security definer set search_path=public as $$
declare t studio_teams; op jsonb; path text[]; doc jsonb; rejected jsonb := '[]'; reason text; i integer:=0; prefix text[]; n integer;
begin
  select * into t from studio_teams where id=p_team for update;
  if not found or not studio_team_member(p_team) then raise exception 'team_access_denied'; end if;
  if jsonb_typeof(p_ops) is distinct from 'array' or jsonb_array_length(p_ops)>2500 or char_length(p_ops::text)>4000000 then raise exception 'invalid_team_operations'; end if;
  if p_batch is not null and exists(select 1 from studio_team_batches where team_id=p_team and batch_id=p_batch) then
    if not exists(select 1 from studio_team_batches where team_id=p_team and batch_id=p_batch and user_id=auth.uid()) then raise exception 'invalid_team_batch'; end if;
    select b.rejected into rejected from studio_team_batches b where b.team_id=p_team and b.batch_id=p_batch;
    return studio_team_snapshot(p_team)||jsonb_build_object('rejected',rejected);
  end if;
  if jsonb_array_length(p_ops)>0 and p_batch is null then raise exception 'missing_team_batch'; end if;
  doc:=t.document;
  -- Keep names edited in Create while map edits continue in Studio.
  doc:=jsonb_set(doc,'{name}',to_jsonb((select name from studio_games where id=t.game_id)));
  for op in select value from jsonb_array_elements(p_ops) loop
    reason:=null;
    if jsonb_typeof(op->'path') is distinct from 'array' or (not coalesce((op->>'remove')::boolean,false) and not op ? 'value') then raise exception 'invalid_team_operation'; end if;
    select array_agg(value order by ord) into path from jsonb_array_elements_text(op->'path') with ordinality as x(value,ord);
    if path is null or array_length(path,1)>24 or path && array['__proto__','prototype','constructor'] or not coalesce((
      (path[1]='name' and array_length(path,1)=1 and char_length(btrim(op->>'value')) between 1 and 40) or
      (path[1]='world' and array_length(path,1)>=2) or
      (path[1] in ('parts','nodes') and array_length(path,1)>=2)
    ),false) then raise exception 'invalid_team_path'; end if;
    if path[1] in ('parts','nodes') and array_length(path,1)>2 and doc#>path[1:2] is null then reason:='object_deleted'; end if;
    if coalesce((op->>'conditional')::boolean,false) and (doc#>path is distinct from case when coalesce((op->>'missing')::boolean,false) then null else op->'before' end) then reason:='changed_by_teammate'; end if;
    if path[1]='nodes' and path[3]='data' and path[4] in ('code','blocks','mode') and (doc#>path is distinct from case when coalesce((op->>'missing')::boolean,false) then null else op->'before' end) then reason:='script_changed'; end if;
    if path[1]='nodes' and exists(select 1 from studio_team_locks where team_id=p_team and node_id=path[2] and (user_id<>auth.uid() or client_id<>coalesce(op->>'client_id','')) and expires_at>now()) then reason:='script_locked'; end if;
    if reason is null then
      if coalesce((op->>'remove')::boolean,false) then doc:=doc#-path;
      else
        -- jsonb_set does not create missing intermediate objects.
        for n in 1..array_length(path,1)-1 loop
          prefix:=path[1:n];
          if doc#>prefix is null then doc:=jsonb_set(doc,prefix,'{}'); end if;
        end loop;
        doc:=jsonb_set(doc,path,op->'value');
      end if;
    else rejected:=rejected||jsonb_build_array(jsonb_build_object('index',i,'reason',reason)); end if;
    i:=i+1;
  end loop;
  if jsonb_typeof(doc->'world') is distinct from 'object' or jsonb_typeof(doc->'parts') is distinct from 'object' or jsonb_typeof(doc->'nodes') is distinct from 'object' or jsonb_typeof(doc->'name') is distinct from 'string' then raise exception 'invalid_team_document'; end if;
  if char_length(doc::text)>20000000 then raise exception 'team_project_too_large'; end if;
  if doc is distinct from t.document then
    update studio_teams set document=doc,revision=revision+1,updated_at=now() where id=p_team;
    perform set_config('triancle.team_write',t.game_id,true);
    update studio_games set map=studio_team_map(doc)::text,name=doc->>'name',updated_at=now() where id=t.game_id;
    perform set_config('triancle.team_write','',true);
  end if;
  if p_batch is not null then insert into studio_team_batches(team_id,batch_id,user_id,rejected) values(p_team,p_batch,auth.uid(),rejected); end if;
  return studio_team_snapshot(p_team)||jsonb_build_object('rejected',rejected);
end $$;

create or replace function public.studio_team_invite(p_team uuid,p_user uuid,p_remove boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare t studio_teams;
begin
  select * into t from studio_teams where id=p_team for update;
  if t.owner_id is distinct from auth.uid() then raise exception 'game_not_owned'; end if;
  if p_user=t.owner_id then raise exception 'cannot_remove_owner'; end if;
  if p_remove then
    delete from studio_team_members where team_id=p_team and user_id=p_user;
    delete from studio_team_locks where team_id=p_team and user_id=p_user;
    update studio_teams set invite_token=gen_random_uuid() where id=p_team;
  else insert into studio_team_members values(p_team,p_user,now()) on conflict do nothing; end if;
  return studio_team_snapshot(p_team);
end $$;
create or replace function public.studio_team_lock(p_team uuid,p_node text,p_client text,p_release boolean default false)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if not studio_team_member(p_team) then raise exception 'team_access_denied'; end if;
  if char_length(p_client)>100 then raise exception 'invalid_client'; end if;
  if p_release then delete from studio_team_locks where team_id=p_team and node_id=p_node and user_id=auth.uid() and client_id=p_client; return true; end if;
  insert into studio_team_locks values(p_team,p_node,auth.uid(),p_client,now()+interval '35 seconds')
    on conflict(team_id,node_id) do update set user_id=excluded.user_id,client_id=excluded.client_id,expires_at=excluded.expires_at
    where studio_team_locks.expires_at<now() or (studio_team_locks.user_id=auth.uid() and studio_team_locks.client_id=p_client);
  return found;
end $$;
create or replace function public.studio_team_play(p_team uuid,p_stop boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare t studio_teams;
begin
  select * into t from studio_teams where id=p_team for update;
  if not found or not studio_team_member(p_team) then raise exception 'team_access_denied'; end if;
  if p_stop then
    if t.owner_id<>auth.uid() and t.play->>'started_by'<>auth.uid()::text then raise exception 'test_not_owned'; end if;
    update studio_teams set play=null where id=p_team;
  elsif t.play is null then
    update studio_teams set play=jsonb_build_object('id',gen_random_uuid(),'started_by',auth.uid(),'revision',t.revision,'map',studio_team_map(t.document),'name',t.document->>'name') where id=p_team;
  end if;
  return studio_team_snapshot(p_team);
end $$;

-- Teammates may read private gamepasses in Studio. Checkout still requires a
-- published game; test purchases stay in memory and never invoke buy_gamepass.
drop policy if exists studio_games_read_team on public.studio_games;
create policy studio_games_read_team on public.studio_games for select to authenticated using(studio_team_game_access(id));
drop policy if exists gamepasses_read_team on public.gamepasses;
create policy gamepasses_read_team on public.gamepasses for select to authenticated using(studio_team_game_access(game_id));

revoke all on function public.studio_team_member(uuid), public.studio_team_game_access(text), public.studio_team_nodes(jsonb,text,text,integer), public.studio_team_map(jsonb), public.studio_team_snapshot(uuid), public.studio_team_start(text,jsonb), public.studio_team_join(uuid), public.studio_team_list(), public.studio_team_sync(uuid,uuid,jsonb), public.studio_team_invite(uuid,uuid,boolean), public.studio_team_lock(uuid,text,text,boolean), public.studio_team_play(uuid,boolean) from public, anon, authenticated;
grant execute on function public.studio_team_game_access(text), public.studio_team_snapshot(uuid), public.studio_team_start(text,jsonb), public.studio_team_join(uuid), public.studio_team_list(), public.studio_team_sync(uuid,uuid,jsonb), public.studio_team_invite(uuid,uuid,boolean), public.studio_team_lock(uuid,text,text,boolean), public.studio_team_play(uuid,boolean) to authenticated;

-- Older/non-team clients must not replace the shared map with a stale snapshot.
create or replace function public.studio_team_guard_map()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.map is distinct from old.map and exists(select 1 from studio_teams where game_id=new.id)
    and coalesce(current_setting('triancle.team_write',true),'')<>new.id then raise exception 'team_project_requires_patch'; end if;
  return new;
end $$;
drop trigger if exists studio_team_guard_map on public.studio_games;
create trigger studio_team_guard_map before update on public.studio_games for each row execute function public.studio_team_guard_map();
revoke all on function public.studio_team_guard_map() from public,anon,authenticated;
