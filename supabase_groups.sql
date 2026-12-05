-- =====================================================================
-- Player groups
--
-- Run this ONCE in the Supabase SQL editor after supabase_schema.sql.
-- Creating a group costs 100 Shapes, charged inside create_group().
-- Groups are public: anyone with the link (or the Groups tab) can join.
-- =====================================================================
begin;

create table if not exists public.groups (
  id          text primary key,
  name        text not null,
  description text,
  owner_id    uuid not null references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists groups_created_idx on public.groups (created_at desc);
create index if not exists groups_owner_idx on public.groups (owner_id);

create table if not exists public.group_members (
  group_id  text not null references public.groups(id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  role      text not null default 'member',
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create index if not exists group_members_user_idx on public.group_members (user_id, joined_at desc);

alter table public.groups enable row level security;
alter table public.group_members enable row level security;

drop policy if exists groups_read on public.groups;
create policy groups_read on public.groups for select using (true);

drop policy if exists groups_update_owner on public.groups;
create policy groups_update_owner on public.groups for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists groups_delete_owner on public.groups;
create policy groups_delete_owner on public.groups for delete to authenticated
  using (owner_id = auth.uid());

drop policy if exists group_members_read on public.group_members;
create policy group_members_read on public.group_members for select using (true);

drop policy if exists group_members_join on public.group_members;
create policy group_members_join on public.group_members for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists group_members_leave on public.group_members;
create policy group_members_leave on public.group_members for delete to authenticated
  using (user_id = auth.uid() or exists (
    select 1 from public.groups g where g.id = group_id and g.owner_id = auth.uid()
  ));

create or replace function public.create_group(p_name text, p_description text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id   text;
  v_name text;
  v_bal  bigint;
begin
  if auth.uid() is null then raise exception 'not_logged_in'; end if;
  v_name := btrim(regexp_replace(coalesce(p_name, ''), '[<>[:cntrl:]]', '', 'g'));
  if char_length(v_name) < 3 or char_length(v_name) > 30 then raise exception 'invalid_name'; end if;

  insert into public.wallet (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  select balance into v_bal from public.wallet where user_id = auth.uid() for update;
  if coalesce(v_bal, 0) < 100 then raise exception 'insufficient_funds'; end if;
  update public.wallet set balance = balance - 100, updated_at = now() where user_id = auth.uid();

  v_id := 'g' || substr(md5(random()::text || clock_timestamp()::text), 1, 10);
  insert into public.groups (id, name, description, owner_id)
  values (v_id, v_name, left(coalesce(p_description, ''), 300), auth.uid());
  insert into public.group_members (group_id, user_id, role)
  values (v_id, auth.uid(), 'owner');
  perform public.tx_log(auth.uid(), 'fee', -100, 'Group creation: ' || v_name, v_id, null);
  return v_id;
end;
$$;

create or replace function public.join_group(p_group text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_logged_in'; end if;
  if not exists (select 1 from public.groups where id = p_group) then raise exception 'group_not_found'; end if;
  insert into public.group_members (group_id, user_id, role)
  values (p_group, auth.uid(), 'member')
  on conflict (group_id, user_id) do nothing;
end;
$$;

create or replace function public.leave_group(p_group text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_logged_in'; end if;
  if exists (select 1 from public.groups where id = p_group and owner_id = auth.uid()) then
    raise exception 'owner_cannot_leave';
  end if;
  delete from public.group_members where group_id = p_group and user_id = auth.uid();
end;
$$;

create or replace function public.delete_group(p_group text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_logged_in'; end if;
  delete from public.groups where id = p_group and owner_id = auth.uid();
  if not found then raise exception 'not_allowed'; end if;
end;
$$;

revoke all on function public.create_group(text, text), public.join_group(text), public.leave_group(text), public.delete_group(text) from public, anon;
grant execute on function public.create_group(text, text), public.join_group(text), public.leave_group(text), public.delete_group(text) to authenticated;

grant select on public.groups, public.group_members to anon, authenticated;
grant insert, delete on public.group_members to authenticated;

commit;
