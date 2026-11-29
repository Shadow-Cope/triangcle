-- =====================================================================
-- Password reset for the Owner
--
-- Run this ONCE in the Supabase SQL editor after supabase_schema.sql.
-- It adds:
--   owner_reset_password(user_id, new_password) - sets a new password for
--     any account, but only when the caller is the Owner (Owner badge or
--     Owen's account). Every reset is written to owner_actions.
--
-- The client calls it from the Owner tab ("Password -> Reset"). The
-- function hashes the password with bcrypt exactly like Supabase Auth,
-- so the player can log in with it immediately.
-- =====================================================================
begin;

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.owner_actions (
  id         bigserial primary key,
  actor      uuid references auth.users(id) on delete set null,
  target     uuid references auth.users(id) on delete set null,
  action     text not null,
  created_at timestamptz not null default now()
);

create index if not exists owner_actions_target_idx
  on public.owner_actions (target, created_at desc);

alter table public.owner_actions enable row level security;

create or replace function public.owner_reset_password(p_user uuid, p_password text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_logged_in'; end if;
  if not (
    exists (select 1 from public.badges where user_id = auth.uid() and badge = 'owner')
    or lower(coalesce(auth.jwt() ->> 'email', '')) = lower('owen@players.bounded.app')
  ) then
    raise exception 'not_allowed';
  end if;
  if p_password is null
     or octet_length(p_password) < 6
     or octet_length(p_password) > 72 then
    raise exception 'invalid_password';
  end if;
  update auth.users
     set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)),
         updated_at = now()
   where id = p_user;
  if not found then raise exception 'no_user'; end if;
  insert into public.owner_actions (actor, target, action)
  values (auth.uid(), p_user, 'reset_password');
end;
$$;

revoke all on function public.owner_reset_password(uuid, text) from public, anon;
grant execute on function public.owner_reset_password(uuid, text) to authenticated;

-- Keep Owner access if the Owen account associates a real recovery email
-- (supabase_owner_only.sql is the canonical copy of this function).
create or replace function public.is_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select lower(coalesce(auth.jwt()->>'email', '')) = lower('owen@players.bounded.app')
      or exists (select 1 from badges where user_id = auth.uid() and badge = 'owner')
      or exists (select 1 from player_profiles where id = auth.uid() and lower(username) = 'owen');
$$;
grant execute on function public.is_owner() to authenticated;

commit;
