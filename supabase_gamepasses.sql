-- Create dashboard / permanent gamepasses. Run after supabase_schema.sql.
-- Safe to re-run: this migration never resets existing games or purchases.
create table if not exists public.gamepasses (
  id uuid primary key default gen_random_uuid(),
  game_id text not null references public.custom_games(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  description text not null default '' check (char_length(description) <= 1000),
  icon text not null default '' check (octet_length(icon) <= 750000),
  price bigint not null check (price between 0 and 1000000),
  on_sale boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists gamepasses_game_idx on public.gamepasses(game_id, created_at);
create table if not exists public.gamepass_inventory (
  user_id uuid not null references auth.users(id) on delete cascade,
  pass_id uuid not null references public.gamepasses(id) on delete cascade,
  purchased_at timestamptz not null default now(),
  primary key(user_id, pass_id)
);
alter table public.gamepasses enable row level security;
alter table public.gamepass_inventory enable row level security;
drop policy if exists gamepasses_read on public.gamepasses;
create policy gamepasses_read on public.gamepasses for select using (true);
drop policy if exists gamepasses_create_own on public.gamepasses;
create policy gamepasses_create_own on public.gamepasses for insert to authenticated
  with check (exists (select 1 from public.custom_games g where g.id = game_id and g.created_by = auth.uid()));
drop policy if exists gamepasses_update_own on public.gamepasses;
create policy gamepasses_update_own on public.gamepasses for update to authenticated
  using (exists (select 1 from public.custom_games g where g.id = game_id and g.created_by = auth.uid()))
  with check (exists (select 1 from public.custom_games g where g.id = game_id and g.created_by = auth.uid()));
drop policy if exists gamepass_inventory_read_own on public.gamepass_inventory;
create policy gamepass_inventory_read_own on public.gamepass_inventory for select to authenticated using (user_id = auth.uid());

-- A pass ID and its game never change, even after renaming or taking it off sale.
create or replace function public.gamepass_keep_identity()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.id <> old.id or new.game_id <> old.game_id or new.created_at <> old.created_at then
    raise exception 'immutable_gamepass_identity';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists gamepass_identity on public.gamepasses;
create trigger gamepass_identity before update on public.gamepasses
  for each row execute function public.gamepass_keep_identity();

create or replace function public.owns_gamepass(p_game text, p_pass uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (
    select 1 from public.gamepasses p where p.id = p_pass and p.game_id = p_game
      and exists (select 1 from public.gamepass_inventory i where i.pass_id = p.id and i.user_id = auth.uid())
  );
$$;

-- All payment, creator earnings, receipts and ownership commit together.
-- Clients cannot grant ownership or submit their own buyer / seller / debit amount.
create or replace function public.buy_gamepass(p_game text, p_pass uuid, p_expected_price bigint)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_pass public.gamepasses;
  v_creator uuid;
  v_taxer uuid;
  v_cut bigint;
  v_balance bigint;
begin
  if auth.uid() is null then raise exception 'not_logged_in'; end if;
  select * into v_pass from public.gamepasses where id = p_pass and game_id = p_game for update;
  if v_pass.id is null then raise exception 'not_for_sale'; end if;
  select created_by into v_creator from public.custom_games where id = p_game for share;
  if v_creator is null or not v_pass.on_sale then raise exception 'not_for_sale'; end if;
  if v_creator = auth.uid() then raise exception 'own_item'; end if;
  if v_pass.price is distinct from p_expected_price then raise exception 'price_changed'; end if;
  if exists (select 1 from public.gamepass_inventory where user_id = auth.uid() and pass_id = p_pass) then
    raise exception 'already_owned';
  end if;
  if v_pass.price > 0 then v_taxer := public.platform_treasury_id(); end if;
  insert into public.wallet(user_id)
    select distinct x from unnest(array[auth.uid(), v_creator, v_taxer]) x where x is not null
    on conflict (user_id) do nothing;
  -- Stable ordering prevents deadlocks for buyers/creators buying from each other.
  perform 1 from public.wallet where user_id in (auth.uid(), v_creator, v_taxer) order by user_id for update;
  update public.wallet set balance = balance - v_pass.price, updated_at = now()
    where user_id = auth.uid() and balance >= v_pass.price returning balance into v_balance;
  if not found then raise exception 'insufficient_funds'; end if;
  v_cut := floor(v_pass.price * 0.8);
  perform public.wallet_add(v_creator, v_cut);
  perform public.tx_log(auth.uid(), 'purchase', -v_pass.price, 'Bought gamepass: ' || v_pass.name, p_pass::text, v_creator);
  perform public.tx_log(v_creator, 'sale', v_cut, 'Sold gamepass: ' || v_pass.name, p_pass::text, auth.uid());
  if v_taxer is not null and v_pass.price - v_cut > 0 then
    perform public.wallet_add(v_taxer, v_pass.price - v_cut);
    perform public.tx_log(v_taxer, 'other', v_pass.price - v_cut, 'Gamepass sale tax: ' || v_pass.name, p_pass::text, auth.uid());
  end if;
  insert into public.gamepass_inventory(user_id, pass_id) values(auth.uid(), p_pass);
  insert into public.notifications(user_id, title, body)
    values(v_creator, 'You sold a gamepass', v_pass.name || ' sold for ' || v_pass.price || ' Shapes.');
  select balance into v_balance from public.wallet where user_id = auth.uid();
  return v_balance;
end $$;

revoke all on public.gamepasses, public.gamepass_inventory from anon, authenticated;
grant select on public.gamepasses to anon, authenticated;
grant insert, update on public.gamepasses to authenticated;
grant select on public.gamepass_inventory to authenticated;
revoke all on function public.buy_gamepass(text, uuid, bigint), public.owns_gamepass(text, uuid), public.gamepass_keep_identity() from public, anon, authenticated;
grant execute on function public.buy_gamepass(text, uuid, bigint), public.owns_gamepass(text, uuid) to authenticated;

-- Preserve private-draft policies if this earlier migration is rerun after
-- supabase_studio_drafts.sql. Unpublished passes must remain creator-only.
do $$ begin
  if to_regclass('public.studio_games') is not null then
    drop policy if exists gamepasses_read on public.gamepasses;
    execute $policy$create policy gamepasses_read on public.gamepasses for select using (
      exists(select 1 from public.custom_games g where g.id = game_id)
      or exists(select 1 from public.studio_games s where s.id = game_id and s.created_by = auth.uid()))$policy$;
    drop policy if exists gamepasses_create_own on public.gamepasses;
    execute $policy$create policy gamepasses_create_own on public.gamepasses for insert to authenticated
      with check(exists(select 1 from public.studio_games s where s.id = game_id and s.created_by = auth.uid()))$policy$;
    drop policy if exists gamepasses_update_own on public.gamepasses;
    execute $policy$create policy gamepasses_update_own on public.gamepasses for update to authenticated
      using(exists(select 1 from public.studio_games s where s.id = game_id and s.created_by = auth.uid()))
      with check(exists(select 1 from public.studio_games s where s.id = game_id and s.created_by = auth.uid()))$policy$;
  end if;
end $$;
