-- Run in the Supabase SQL editor for the project containing public.user_data.
-- The existing table and its user-isolation RLS policy remain in place.
-- Back up data first. Resolve duplicate (user_id, title) rows before creating
-- the unique index; this script does not delete any data.
-- The restrictive ownership policies below apply even if other permissive
-- policies exist. Review their effect on other applications before running.
alter table public.user_data
  add column if not exists revision integer not null default 0;

create unique index if not exists user_data_user_title_unique
  on public.user_data (user_id, title);

alter table public.user_data enable row level security;
grant select, insert, update, delete on public.user_data to authenticated;

-- Restrictive policies are combined with AND: an existing permissive policy
-- is still needed, but no other permissive policy can bypass this ownership check.
drop policy if exists "tracker enforce user ownership" on public.user_data;
create policy "tracker enforce user ownership" on public.user_data
  as restrictive for all to public
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- COAE retains its original path; other exams have separate backups.
insert into storage.buckets (id, name, public)
values ('tracker-backups', 'tracker-backups', false)
on conflict (id) do update set public = false;

drop policy if exists "tracker backup read own" on storage.objects;
create policy "tracker backup read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'tracker-backups' and (name = (select auth.uid())::text || '/backup.json' or name ~ ('^' || (select auth.uid())::text || '/(cape|cdep|cdsa|cjca|cpts|cwee|cwes|cwpe)/backup[.]json$')));

drop policy if exists "tracker backup insert own" on storage.objects;
create policy "tracker backup insert own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'tracker-backups' and (name = (select auth.uid())::text || '/backup.json' or name ~ ('^' || (select auth.uid())::text || '/(cape|cdep|cdsa|cjca|cpts|cwee|cwes|cwpe)/backup[.]json$')));

drop policy if exists "tracker backup update own" on storage.objects;
create policy "tracker backup update own" on storage.objects
  for update to authenticated
  using (bucket_id = 'tracker-backups' and (name = (select auth.uid())::text || '/backup.json' or name ~ ('^' || (select auth.uid())::text || '/(cape|cdep|cdsa|cjca|cpts|cwee|cwes|cwpe)/backup[.]json$')))
  with check (bucket_id = 'tracker-backups' and (name = (select auth.uid())::text || '/backup.json' or name ~ ('^' || (select auth.uid())::text || '/(cape|cdep|cdsa|cjca|cpts|cwee|cwes|cwpe)/backup[.]json$')));

drop policy if exists "tracker backup delete own" on storage.objects;
create policy "tracker backup delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'tracker-backups' and (name = (select auth.uid())::text || '/backup.json' or name ~ ('^' || (select auth.uid())::text || '/(cape|cdep|cdsa|cjca|cpts|cwee|cwes|cwpe)/backup[.]json$')));

-- Prevent unrelated permissive storage policies from broadening this bucket.
drop policy if exists "tracker enforce backup ownership" on storage.objects;
create policy "tracker enforce backup ownership" on storage.objects
  as restrictive for all to public
  using (bucket_id <> 'tracker-backups' or name = (select auth.uid())::text || '/backup.json' or name ~ ('^' || (select auth.uid())::text || '/(cape|cdep|cdsa|cjca|cpts|cwee|cwes|cwpe)/backup[.]json$'))
  with check (bucket_id <> 'tracker-backups' or name = (select auth.uid())::text || '/backup.json' or name ~ ('^' || (select auth.uid())::text || '/(cape|cdep|cdsa|cjca|cpts|cwee|cwes|cwpe)/backup[.]json$'));