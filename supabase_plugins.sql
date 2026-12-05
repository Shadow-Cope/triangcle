-- Triancle Studio · Community plugins
-- Run this once in the Supabase SQL editor.

create extension if not exists pgcrypto;

create table if not exists public.studio_plugins (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  owner_name text not null default 'Player',
  name text not null,
  description text not null default '',
  category text not null default 'Utility',
  version text not null default '1.0.0',
  code text not null default '',
  downloads integer not null default 0,
  rating_sum integer not null default 0,
  rating_count integer not null default 0,
  rating_avg numeric(3,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists studio_plugins_updated_idx on public.studio_plugins (updated_at desc);
create index if not exists studio_plugins_rating_idx on public.studio_plugins (rating_avg desc, rating_count desc);

create table if not exists public.studio_plugin_reviews (
  id uuid primary key default gen_random_uuid(),
  plugin_id uuid not null references public.studio_plugins(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  user_name text not null default 'Player',
  stars smallint not null check (stars between 1 and 5),
  review text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (plugin_id, user_id)
);

create index if not exists studio_plugin_reviews_plugin_idx on public.studio_plugin_reviews (plugin_id, created_at desc);

alter table public.studio_plugins enable row level security;
alter table public.studio_plugin_reviews enable row level security;

drop policy if exists "studio plugins are readable" on public.studio_plugins;
create policy "studio plugins are readable" on public.studio_plugins
  for select using (true);

drop policy if exists "studio plugin reviews are readable" on public.studio_plugin_reviews;
create policy "studio plugin reviews are readable" on public.studio_plugin_reviews
  for select using (true);

grant select on public.studio_plugins to anon, authenticated;
grant select on public.studio_plugin_reviews to anon, authenticated;
revoke insert, update, delete on public.studio_plugins from anon, authenticated;
revoke insert, update, delete on public.studio_plugin_reviews from anon, authenticated;

create or replace function public.publish_studio_plugin(
  p_name text,
  p_description text,
  p_category text,
  p_version text,
  p_code text,
  p_id uuid default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  uname text;
  pid uuid;
  pname text := trim(coalesce(p_name, ''));
  pdesc text := trim(coalesce(p_description, ''));
  pcat text := trim(coalesce(p_category, 'Utility'));
  pver text := trim(coalesce(p_version, '1.0.0'));
begin
  if uid is null then raise exception 'Sign in to publish plugins.'; end if;
  if char_length(pname) < 3 or char_length(pname) > 60 then
    raise exception 'Plugin name must be 3-60 characters.';
  end if;
  if char_length(pdesc) > 600 then raise exception 'Description is too long.'; end if;
  if char_length(pcat) < 2 or char_length(pcat) > 30 then pcat := 'Utility'; end if;
  if char_length(pver) < 1 or char_length(pver) > 20 then pver := '1.0.0'; end if;
  if char_length(coalesce(p_code, '')) < 1 then raise exception 'Plugin code is empty.'; end if;
  if char_length(p_code) > 200000 then raise exception 'Plugin code is too large.'; end if;

  select username into uname from public.player_profiles where id = uid;
  uname := coalesce(nullif(uname, ''), 'Player');

  if p_id is null then
    insert into public.studio_plugins (owner_id, owner_name, name, description, category, version, code)
    values (uid, uname, pname, pdesc, pcat, pver, p_code)
    returning id into pid;
  else
    select id into pid from public.studio_plugins where id = p_id and owner_id = uid;
    if pid is null then raise exception 'Plugin not found or not yours.'; end if;
    update public.studio_plugins
      set name = pname, description = pdesc, category = pcat, version = pver,
          code = p_code, owner_name = uname, updated_at = now()
      where id = pid;
  end if;
  return pid;
end;
$$;

create or replace function public.delete_studio_plugin(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first.'; end if;
  delete from public.studio_plugins where id = p_id and owner_id = uid;
  return found;
end;
$$;

create or replace function public.rate_studio_plugin(
  p_plugin uuid,
  p_stars integer,
  p_text text
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  uname text;
  stars integer := floor(coalesce(p_stars, 0));
  body text := trim(coalesce(p_text, ''));
begin
  if uid is null then raise exception 'Sign in to rate plugins.'; end if;
  if stars < 1 or stars > 5 then raise exception 'Choose 1 to 5 stars.'; end if;
  if char_length(body) > 1000 then raise exception 'Review is too long.'; end if;
  if not exists (select 1 from public.studio_plugins where id = p_plugin) then
    raise exception 'Plugin not found.';
  end if;

  select username into uname from public.player_profiles where id = uid;
  uname := coalesce(nullif(uname, ''), 'Player');

  insert into public.studio_plugin_reviews (plugin_id, user_id, user_name, stars, review)
  values (p_plugin, uid, uname, stars, body)
  on conflict (plugin_id, user_id) do update
    set stars = excluded.stars,
        review = excluded.review,
        user_name = excluded.user_name,
        updated_at = now();

  update public.studio_plugins p
    set rating_sum = coalesce((select sum(r.stars) from public.studio_plugin_reviews r where r.plugin_id = p_plugin), 0),
        rating_count = coalesce((select count(*) from public.studio_plugin_reviews r where r.plugin_id = p_plugin), 0),
        rating_avg = coalesce(round((select avg(r.stars) from public.studio_plugin_reviews r where r.plugin_id = p_plugin)::numeric, 2), 0)
    where p.id = p_plugin;
end;
$$;

create or replace function public.increment_plugin_download(p_plugin uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  update public.studio_plugins set downloads = downloads + 1 where id = p_plugin;
end;
$$;

grant execute on function public.publish_studio_plugin(text, text, text, text, text, uuid) to authenticated;
grant execute on function public.delete_studio_plugin(uuid) to authenticated;
grant execute on function public.rate_studio_plugin(uuid, integer, text) to authenticated;
grant execute on function public.increment_plugin_download(uuid) to authenticated;
