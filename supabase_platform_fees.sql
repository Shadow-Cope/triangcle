-- Run after the base schema and installed feature migrations. Safe to rerun.
-- All platform fees and sale taxes now go to the account named Triancle.
-- The Triancle account must exist; missing recipients roll back the charge.
-- Existing balances, images and transaction history are not changed.
begin;

create or replace function public.platform_treasury_id()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from public.player_profiles where lower(username) = 'triancle' limit 1;
  if v_id is null then raise exception 'triancle_account_missing'; end if;
  return v_id;
end $$;

create or replace function public.tx_log(p_user uuid, p_kind text, p_amount bigint,
                                         p_desc text, p_item text default null, p_other uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_treasury uuid;
begin
  if p_kind = 'fee' and p_amount < 0 then
    v_treasury := public.platform_treasury_id();
    perform public.wallet_add(v_treasury, -p_amount);
    insert into public.transactions(user_id, kind, amount, description, item_id, other_user)
      values(v_treasury, 'other', -p_amount, p_desc, p_item, p_user);
  end if;
  insert into transactions (user_id, kind, amount, description, item_id, other_user)
  values (p_user, p_kind, p_amount, p_desc, p_item, coalesce(v_treasury, p_other));
end $$;

create or replace function public.buy_ugc_item(p_item text, p_expected_price bigint)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_item   ugc_items;
  v_bal    bigint;
  v_taxer  uuid;
  v_cut    bigint;
begin
  if auth.uid() is null then raise exception 'not_logged_in'; end if;
  select * into v_item from ugc_items where id = p_item;
  if v_item.id is null then raise exception 'not_for_sale'; end if;
  if v_item.creator = auth.uid() then raise exception 'own_item'; end if;
  if not v_item.published then raise exception 'not_for_sale'; end if;
  if v_item.price <> p_expected_price then raise exception 'price_changed'; end if;
  if exists (select 1 from ugc_inventory where user_id = auth.uid() and item_id = p_item) then
    raise exception 'already_owned';
  end if;
  insert into wallet (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  select balance into v_bal from wallet where user_id = auth.uid();
  if coalesce(v_bal, 0) < v_item.price then raise exception 'insufficient_funds'; end if;

  v_cut := floor(v_item.price * 0.8);
  perform wallet_add(auth.uid(), -v_item.price);
  perform wallet_add(v_item.creator, v_cut);
  perform tx_log(auth.uid(), 'purchase', -v_item.price, 'Bought ' || v_item.name, v_item.id, v_item.creator);
  perform tx_log(v_item.creator, 'sale', v_cut, 'Sold ' || v_item.name, v_item.id, auth.uid());

  if v_item.price > 0 then v_taxer := public.platform_treasury_id(); end if;
  if v_taxer is not null and v_item.price - v_cut > 0 then
    perform wallet_add(v_taxer, v_item.price - v_cut);
    perform tx_log(v_taxer, 'other', v_item.price - v_cut, 'Sale tax: ' || v_item.name, v_item.id, auth.uid());
  end if;

  insert into ugc_inventory (user_id, item_id) values (auth.uid(), p_item)
    on conflict (user_id, item_id) do nothing;
  update ugc_items set sales = sales + 1 where id = p_item;
  insert into notifications (user_id, title, body)
    values (v_item.creator, 'You sold an item', v_item.name || ' sold for ' || v_item.price || ' Shapes.');
  select balance into v_bal from wallet where user_id = auth.uid();
  return coalesce(v_bal, 0);
end $$;

create or replace function public.set_item_sale(p_item text, p_price bigint, p_published boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_item ugc_items;
  v_bal  bigint;
  v_fee  bigint;
begin
  if auth.uid() is null then raise exception 'not_logged_in'; end if;
  select * into v_item from ugc_items where id = p_item;
  if v_item.id is null then raise exception 'not_found'; end if;
  if v_item.creator <> auth.uid() then raise exception 'not_owned'; end if;
  if p_price is not null and (p_price < 0 or p_price > 1000000) then raise exception 'bad_price'; end if;
  v_fee := floor(coalesce(p_price, v_item.price) * 0.15);
  if p_published and (v_item.price <> coalesce(p_price, v_item.price) or v_item.published is distinct from p_published) then
    select coalesce(balance, 0) into v_bal from wallet where user_id = auth.uid();
    if coalesce(v_bal, 0) < v_fee then raise exception 'insufficient_funds'; end if;
    if v_fee > 0 then
      perform wallet_add(auth.uid(), -v_fee);
      perform tx_log(auth.uid(), 'fee', -v_fee, 'Sale fee: ' || v_item.name, p_item, null);
    end if;
  end if;
  update ugc_items
     set price = coalesce(p_price, price),
         published = coalesce(p_published, published),
         published_at = case when coalesce(p_published, published) then coalesce(published_at, now()) else published_at end,
         updated_at = now()
   where id = p_item;
end $$;

create or replace function public.change_username(p_new text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_old   text;
  v_bal   bigint;
  v_email text;
  v_dom   text;
  cost constant bigint := 150;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if p_new !~ '^[A-Za-z0-9_]{3,20}$' then raise exception 'invalid'; end if;
  select username into v_old from player_profiles where id = auth.uid();
  if v_old is null then raise exception 'no_profile'; end if;
  if lower(p_new) = lower(v_old) then raise exception 'same'; end if;
  if not username_available(p_new) then raise exception 'taken'; end if;
  select coalesce(balance, 0) into v_bal from wallet where user_id = auth.uid();
  if coalesce(v_bal, 0) < cost then raise exception 'not_enough'; end if;

  perform wallet_add(auth.uid(), -cost);
  perform tx_log(auth.uid(), 'fee', -cost, 'Username change', null, null);
  insert into username_history (user_id, old_username) values (auth.uid(), v_old);
  update player_profiles set username = p_new, updated_at = now() where id = auth.uid();

  select email into v_email from auth.users where id = auth.uid();
  v_dom := split_part(coalesce(v_email, ''), '@', 2);
  if v_dom = '' then v_dom := 'players.bounded.app'; end if;
  update auth.users set email = lower(p_new) || '@' || v_dom where id = auth.uid();

  return jsonb_build_object('username', p_new);
end $$;

create or replace function public.ugc_upload_fee()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_fee bigint;
  v_bal bigint;
begin
  if new.attach in ('Shirt', 'Pants') then v_fee := 5;
  elsif new.attach = 'Face' then v_fee := 0;
  else v_fee := 150;
  end if;
  if v_fee = 0 or exists (select 1 from badges where user_id = new.creator and badge in ('owner', 'admin', 'ugc')) then
    return new;
  end if;
  select coalesce(balance, 0) into v_bal from wallet where user_id = new.creator;
  if coalesce(v_bal, 0) < v_fee then raise exception 'insufficient_funds'; end if;
  perform wallet_add(new.creator, -v_fee);
  perform tx_log(new.creator, 'fee', -v_fee, 'Upload fee: ' || new.name, new.id, null);
  return new;
end $$;

revoke all on function public.platform_treasury_id(), public.tx_log(uuid, text, bigint, text, text, uuid) from public, anon, authenticated;

do $migration$ begin
  if to_regprocedure('public.buy_gamepass(text,uuid,bigint)') is not null then
    execute $definition$create or replace function public.buy_gamepass(p_game text, p_pass uuid, p_expected_price bigint)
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
end $$;$definition$;
  end if;
end $migration$;

do $migration$ begin
  if to_regprocedure('public.create_group(text,text)') is not null then
    execute $definition$create or replace function public.create_group(p_name text, p_description text)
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
$$;$definition$;
  end if;
end $migration$;

commit;
