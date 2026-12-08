-- Phase 0 P0-A: read-only check of tenant isolation on a live Supabase project.
--
-- Run in the Supabase SQL editor after 067 (and again after 068). It only reads pg_catalog and information_schema:
-- no table data is read and nothing is changed. It returns one result set; sort or filter on "status".
--   status = 'ok'      matches what supabase/README.md's RLS inventory says the table or function should be;
--   status = 'REVIEW'  differs from the inventory, or is an object no repo migration creates (dashboard drift).
--
-- Columns: section | object | detail | status

with
-- Tables shared by design (public reference data) or customer-callable security-definer functions, per the README.
shared(t) as (values ('operator_directory'), ('basin_operators'), ('eia_price_snapshots'), ('trrc_well_log_lists'), ('trrc_well_logs'), ('log_library_files')),
service_only(t) as (values ('mineral_roll_imports'), ('mineral_roll_interests'), ('brain_operators'), ('mineral_finder_snapshots'), ('mineral_finder_wells'),
  ('discovery_screen_batches'), ('permit_alert_sent'), ('owners'), ('tracts'), ('ownership_history'), ('drilling_permits'), ('leads')),
customer_definer(f) as (values ('enqueue_api_package(uuid,jsonb,jsonb)'), ('retry_api_package(uuid)'), ('save_reviewed_mineral_position(uuid,text,uuid,jsonb)'),
  ('enqueue_mineral_finder(uuid,jsonb)'), ('brain_access()'), ('enqueue_brain_investigation(uuid,text,jsonb,text)'), ('enqueue_discovery_campaign(uuid,text,jsonb)'), ('discovery_access()')),
tables as (
  select c.oid, c.relname as t, c.relrowsecurity as rls, c.relforcerowsecurity as force_rls
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
),
privs as (
  select t.t,
    concat_ws('', case when has_table_privilege('anon', t.oid, 'select') then 'S' end, case when has_table_privilege('anon', t.oid, 'insert') then 'I' end,
      case when has_table_privilege('anon', t.oid, 'update') then 'U' end, case when has_table_privilege('anon', t.oid, 'delete') then 'D' end) as anon,
    concat_ws('', case when has_table_privilege('authenticated', t.oid, 'select') then 'S' end, case when has_table_privilege('authenticated', t.oid, 'insert') then 'I' end,
      case when has_table_privilege('authenticated', t.oid, 'update') then 'U' end, case when has_table_privilege('authenticated', t.oid, 'delete') then 'D' end) as auth
  from tables t
),
pols as (
  select p.tablename as t, count(*) as n,
    string_agg(format('%s [%s to %s] using(%s)%s', p.policyname, p.cmd, array_to_string(p.roles, ','), coalesce(p.qual, '-'),
      case when p.with_check is not null then format(' check(%s)', p.with_check) else '' end), ' | ' order by p.policyname) as list,
    bool_or(p.cmd in ('SELECT', 'ALL') and btrim(coalesce(p.qual, '')) = 'true') as select_true
  from pg_policies p where p.schemaname = 'public' group by p.tablename
)
-- 1. Every public table: RLS flag, grants to anon / authenticated (S I U D), policies.
select 'table' as section, t.t as object,
  format('rls=%s%s anon=%s authenticated=%s policies=%s: %s', case when t.rls then 'on' else 'off' end, case when t.force_rls then ' (forced)' else '' end,
    coalesce(nullif(pr.anon, ''), 'none'), coalesce(nullif(pr.auth, ''), 'none'), coalesce(po.n, 0), coalesce(po.list, '-')) as detail,
  case
    when not t.rls then 'REVIEW'
    when t.t in (select t from service_only) and (pr.anon <> '' or pr.auth <> '') and t.t like 'mineral_roll%' then 'REVIEW'
    when t.t in (select t from service_only) and coalesce(po.n, 0) > 0 then 'REVIEW'
    when coalesce(po.select_true, false) and t.t not in (select t from shared) then 'REVIEW'
    when t.t in ('profiles', 'subscriptions') and pr.auth ~ '[IUD]' then 'REVIEW'
    else 'ok'
  end as status
from tables t left join privs pr on pr.t = t.t left join pols po on po.t = t.t

union all
-- 2. Security-definer functions in public and who may execute them.
select 'function', p.oid::regprocedure::text,
  format('security definer; anon=%s authenticated=%s', has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute')),
  case
    when has_function_privilege('anon', p.oid, 'execute') then 'REVIEW'
    when has_function_privilege('authenticated', p.oid, 'execute') and regexp_replace(p.oid::regprocedure::text, '^public\.', '') not in (select f from customer_definer) then 'REVIEW'
    else 'ok'
  end
from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef

union all
-- 3. Storage policies (buckets are not tables; the folder rule is the tenant boundary).
select 'storage policy', p.policyname, format('[%s to %s] using(%s)%s', p.cmd, array_to_string(p.roles, ','), coalesce(p.qual, '-'),
    case when p.with_check is not null then format(' check(%s)', p.with_check) else '' end),
  case when array_to_string(p.roles, ',') ~ 'anon|public' or (coalesce(p.qual, '') || coalesce(p.with_check, '')) !~ 'foldername' then 'REVIEW' else 'ok' end
from pg_policies p where p.schemaname = 'storage' and p.tablename = 'objects'

union all
-- 4. Buckets and whether they are public.
select 'bucket', b.id, format('public=%s', b.public), case when b.public then 'REVIEW' else 'ok' end
from storage.buckets b

order by 1, 4 desc, 2;
