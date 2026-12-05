-- Reusable Create images. Run after supabase_schema.sql. Safe to rerun.
-- PNG bytes are immutable once an image is ready, so existing game IDs never
-- silently point at replacement content. A 10 Shapes hold is taken before bytes
-- can be uploaded, credited to Triancle on completion, or refunded on cleanup.
create table if not exists public.creator_images (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid references auth.users(id) on delete set null,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  width integer not null check (width between 1 and 2048),
  height integer not null check (height between 1 and 2048),
  byte_size integer not null check (byte_size between 1 and 5242880),
  ready boolean not null default false,
  upload_fee integer not null default 0 check (upload_fee in (0, 10)),
  created_at timestamptz not null default now()
);
alter table public.creator_images add column if not exists upload_fee integer not null default 0 check (upload_fee in (0, 10));
create index if not exists creator_images_creator_idx on public.creator_images(creator_id, created_at desc);
alter table public.creator_images enable row level security;
revoke all on public.creator_images from anon, authenticated;
grant select on public.creator_images to anon, authenticated;
grant insert, delete on public.creator_images to authenticated;
grant update(ready) on public.creator_images to authenticated;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values('creator-images', 'creator-images', true, 5242880, array['image/png'])
on conflict(id) do update set public = true, file_size_limit = 5242880, allowed_mime_types = array['image/png'];

drop policy if exists creator_images_read on public.creator_images;
create policy creator_images_read on public.creator_images for select
  using(ready or creator_id = auth.uid());
drop policy if exists creator_images_insert on public.creator_images;
create policy creator_images_insert on public.creator_images for insert to authenticated
  with check(creator_id = auth.uid() and not ready);
drop policy if exists creator_images_finish on public.creator_images;
create policy creator_images_finish on public.creator_images for update to authenticated
  using(creator_id = auth.uid() and not ready)
  with check(creator_id = auth.uid() and ready and exists(
    select 1 from storage.objects o where o.bucket_id = 'creator-images' and o.name = creator_images.id::text || '.png'
  ));
drop policy if exists creator_images_cleanup on public.creator_images;
create policy creator_images_cleanup on public.creator_images for delete to authenticated
  using(creator_id = auth.uid() and not ready and not exists(
    select 1 from storage.objects o where o.bucket_id = 'creator-images' and o.name = creator_images.id::text || '.png'
  ));

drop policy if exists creator_image_files_read on storage.objects;
create policy creator_image_files_read on storage.objects for select
  using(bucket_id = 'creator-images');
drop policy if exists creator_image_files_insert on storage.objects;
create policy creator_image_files_insert on storage.objects for insert to authenticated
  with check(bucket_id = 'creator-images' and exists(
    select 1 from public.creator_images i where storage.objects.name = i.id::text || '.png' and i.creator_id = auth.uid() and not i.ready
  ));
drop policy if exists creator_image_files_cleanup on storage.objects;
create policy creator_image_files_cleanup on storage.objects for delete to authenticated
  using(bucket_id = 'creator-images' and exists(
    select 1 from public.creator_images i where storage.objects.name = i.id::text || '.png' and i.creator_id = auth.uid() and not i.ready
  ));
-- No UPDATE policy for these storage objects: uploads always use upsert:false.

create or replace function public.creator_image_fee()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is null or new.creator_id is distinct from auth.uid() or new.ready then
      raise exception 'not_allowed';
    end if;
    perform public.platform_treasury_id();
    insert into public.wallet(user_id) values(auth.uid()) on conflict(user_id) do nothing;
    update public.wallet set balance = balance - 10, updated_at = now()
      where user_id = auth.uid() and balance >= 10;
    if not found then raise exception 'insufficient_funds'; end if;
    new.upload_fee := 10;
    new.created_at := now();
    return new;
  elsif tg_op = 'UPDATE' then
    if not old.ready and new.ready then
      if old.upload_fee <> 10 then raise exception 'upload_reservation_required'; end if;
      if not exists(select 1 from storage.objects where bucket_id = 'creator-images' and name = old.id::text || '.png') then
        raise exception 'image_not_uploaded';
      end if;
      perform public.tx_log(old.creator_id, 'fee', -10, 'Image upload: ' || old.name, old.id::text, null);
    elsif old.ready and not new.ready then raise exception 'immutable_image';
    end if;
    return new;
  else
    if not old.ready and old.upload_fee = 10 and old.creator_id is not null then
      perform public.wallet_add(old.creator_id, 10);
    end if;
    return old;
  end if;
end $$;
drop trigger if exists creator_image_fee on public.creator_images;
create trigger creator_image_fee before insert or update of ready or delete on public.creator_images
  for each row execute function public.creator_image_fee();
revoke all on function public.creator_image_fee() from public, anon, authenticated;
