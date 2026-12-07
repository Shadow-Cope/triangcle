-- =====================================================================
-- Alpha Publisher publishing gate (run after supabase_publish.sql)
-- Studio is open to every account. Only the Alpha Publisher badge can
-- upload or update a public game; private Studio drafts stay available.
-- Safe to rerun.
-- =====================================================================
begin;

create or replace function public.can_publish()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_staff()
      or exists (select 1 from badges where user_id = auth.uid() and badge = 'alpha');
$$;
revoke all on function public.can_publish() from public, anon;
grant execute on function public.can_publish() to authenticated;

drop policy if exists custom_games_insert_own on public.custom_games;
create policy custom_games_insert_own on public.custom_games
  for insert to authenticated
  with check (created_by = auth.uid() and public.can_publish());

drop policy if exists custom_games_update_own on public.custom_games;
create policy custom_games_update_own on public.custom_games
  for update to authenticated
  using ((created_by = auth.uid() or public.is_staff()) and public.can_publish())
  with check ((created_by = auth.uid() or public.is_staff()) and public.can_publish());

create or replace function public.update_studio_game_details(p_id text, p_name text, p_owner_name text,
  p_description text, p_max_players integer, p_icon text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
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

commit;
