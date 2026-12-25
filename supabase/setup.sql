-- Run in the Supabase SQL editor for the project containing public.user_data.
-- The existing table and its user-isolation RLS policy remain in place.
-- Back up data first. Resolve duplicate (user_id, title) rows before creating
-- the unique index; this script does not delete any data.
alter table public.user_data
  add column if not exists revision integer not null default 0;

create unique index if not exists user_data_user_title_unique
  on public.user_data (user_id, title);

alter table public.user_data enable row level security;
grant select, insert, update, delete on public.user_data to authenticated;

-- Only <authenticated user ID>/backup.json is accessible in this bucket.
insert into storage.buckets (id, name, public)
values ('tracker-backups', 'tracker-backups', false)
on conflict (id) do update set public = false;

drop policy if exists "tracker backup read own" on storage.objects;
create policy "tracker backup read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'tracker-backups' and name = (select auth.uid())::text || '/backup.json');

drop policy if exists "tracker backup insert own" on storage.objects;
create policy "tracker backup insert own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'tracker-backups' and name = (select auth.uid())::text || '/backup.json');

drop policy if exists "tracker backup update own" on storage.objects;
create policy "tracker backup update own" on storage.objects
  for update to authenticated
  using (bucket_id = 'tracker-backups' and name = (select auth.uid())::text || '/backup.json')
  with check (bucket_id = 'tracker-backups' and name = (select auth.uid())::text || '/backup.json');

drop policy if exists "tracker backup delete own" on storage.objects;
create policy "tracker backup delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'tracker-backups' and name = (select auth.uid())::text || '/backup.json');