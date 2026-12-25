-- Read-only metadata audit. Run as a project administrator in the Supabase SQL editor.
-- Does not prove policy safety, exercise authorization, or read tracker contents.
-- Review all outputs, including other policies, views, and exposed functions.
select n.nspname as schema_name, c.relname as table_name,
       c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced,
       pg_get_userbyid(c.relowner) as table_owner
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where (n.nspname, c.relname) in (('public', 'user_data'), ('storage', 'objects'));

select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where (schemaname, tablename) in (('public', 'user_data'), ('storage', 'objects'))
order by schemaname, tablename, policyname;

select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets where id = 'tracker-backups';

select r.role_name, t.table_name, p.privilege,
       has_table_privilege(r.role_name, t.table_name, p.privilege) as allowed
from (values ('anon'), ('authenticated'), ('service_role')) r(role_name)
cross join (values ('public.user_data'), ('storage.objects')) t(table_name)
cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(privilege)
order by 1, 2, 3;

select rolname, rolsuper, rolbypassrls, rolinherit
from pg_roles where rolname in ('anon', 'authenticated', 'service_role');

select indexname, indexdef from pg_indexes
where schemaname = 'public' and tablename = 'user_data';

-- Inspect exposed functions and views separately, especially SECURITY DEFINER
-- functions or owner-security views that may access tables outside normal RLS.