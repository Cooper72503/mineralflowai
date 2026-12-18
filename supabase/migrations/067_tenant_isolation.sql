-- Phase 0 P0-A: tenant isolation and mineral-owner data lockdown.
--
-- What this changes (each section is guarded with to_regclass / existence checks and is idempotent, so the file
-- applies cleanly whether or not 044-050 and 060-062 are present, and can be re-run at any time):
--
--  1. Completed documents and their extractions (015) are no longer readable by every signed-in account. The owner
--     policies of 005 and 009 still give each account its own rows. An extraction can only be written for a document
--     the caller owns.
--  2. The county mineral rolls (038; 061 was the interim containment) become server-only: no select/insert/update/
--     delete for anon or authenticated on either table or the id sequence, every read policy dropped, 061's policy
--     and mineral_roll_access() dropped. Owner names and mailing addresses are read only by the service role, in
--     server code (frontend/lib/trrc/ownership/roll-access.ts), and leave the server through one redaction boundary.
--  3. Rows that hang off a run or a title research job (019/023/027/028 child tables) are written only under the
--     caller's own run and job, and may only reference rows the caller can see. Every owner reference that is set
--     must be the caller's (027's widened policies required only one of run or job; 028's checked user_id alone).
--  4. The legacy "documents" storage bucket (003) is limited to the caller's own folder; anon access is removed.
--  5. The 001 tables (owners, tracts, ownership_history, drilling_permits, leads) get RLS and lose anon/authenticated
--     grants. No current app or worker code uses them. They become service-role only.
--  6. public.profiles is created when the project has none (production had none, found 2026-12-17), with RLS that
--     lets a signed-in user read, insert and update only their own row, and one row per existing account with a
--     7-day trial starting now. Only on creation: an existing profiles table is left alone, and re-running this file
--     never re-opens writes that 068 removed. Added in P0-B on Cooper's decision of 2026-12-17.
--
-- Security-definer functions: every one a customer can call already takes identity from auth.uid(); none is changed
-- here (proven by supabase/tests/tenant-isolation.mjs). Shared-by-design tables (operator_directory,
-- basin_operators, eia_price_snapshots, trrc_well_log_lists, trrc_well_logs, log_library_files) are not touched.
--
-- Deploy order: deploy the frontend that reads the rolls with the service role first, then apply this file, then
-- P0-B's code (it reads public.profiles, which section 6 may create). 068 (profiles/subscriptions write lockdown) is
-- separate and goes live only after P0-B's code is live.
-- If 044-050 or 060-062 are applied after this file, re-run this file: every section is guarded and idempotent.
-- Rollback sketch (not applied; it re-opens the exposure): supabase/migrations/rollback/067_rollback.sql.

-- ── 1. 015: no global read of completed documents or their extractions ───────────────────────────────────────
do $$
begin
  if to_regclass('public.documents') is not null then
    drop policy if exists "documents_authenticated_select_completed_global" on public.documents;
  end if;
  if to_regclass('public.document_extractions') is not null then
    drop policy if exists "document_extractions_select_for_completed_documents" on public.document_extractions;
    if to_regclass('public.documents') is not null then
      drop policy if exists "document_extractions_insert_own" on public.document_extractions;
      create policy "document_extractions_insert_own" on public.document_extractions for insert to authenticated
        with check (auth.uid() = user_id and exists (
          select 1 from public.documents d where d.id = document_extractions.document_id and d.user_id = auth.uid()));
      drop policy if exists "document_extractions_update_own" on public.document_extractions;
      create policy "document_extractions_update_own" on public.document_extractions for update to authenticated
        using (auth.uid() = user_id)
        with check (auth.uid() = user_id and exists (
          select 1 from public.documents d where d.id = document_extractions.document_id and d.user_id = auth.uid()));
    end if;
  end if;
end $$;

-- ── 2. 038 / 061: the mineral rolls are server-only ──────────────────────────────────────────────────────────
do $$
declare
  t text;
  seq text;
begin
  foreach t in array array['mineral_roll_imports', 'mineral_roll_interests'] loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I enable row level security', t);
      execute format('revoke all on table public.%I from public, anon, authenticated', t);
      execute format('grant select, insert, update, delete on table public.%I to service_role', t);
    end if;
  end loop;
  if to_regclass('public.mineral_roll_imports') is not null then
    drop policy if exists "Signed-in users read mineral roll imports" on public.mineral_roll_imports;
  end if;
  if to_regclass('public.mineral_roll_interests') is not null then
    drop policy if exists "Signed-in users read mineral roll interests" on public.mineral_roll_interests;
    drop policy if exists "Owner-data accounts read mineral roll interests" on public.mineral_roll_interests;
    seq := pg_get_serial_sequence('public.mineral_roll_interests', 'id');
    if seq is not null then
      execute format('revoke all on sequence %s from public, anon, authenticated', seq);
      execute format('grant usage, select on sequence %s to service_role', seq);
    end if;
  end if;
end $$;
-- 061's interim access function; its policy is dropped above.
drop function if exists public.mineral_roll_access();

-- ── 3. Writes stay under the caller's own run, job and referenced rows ───────────────────────────────────────
-- A referenced row counts as the caller's when the caller can see it: every parent named here is itself an
-- owner-scoped table, and policy subqueries run under the caller's own RLS.
do $$
declare
  r record;
  owner_expr text;
  refs text;
  ref text;
begin
  -- 027 title entities, widened by 028 to "run owner OR job owner". Now: at least one owner set, and every owner
  -- that is set belongs to the caller; plus the rows each one points at.
  for r in
    select * from (values
      ('title_instruments',        'Users see own title instruments',        array['document_id:title_documents']),
      ('title_instrument_parties', 'Users see own title instrument parties', array['instrument_id:title_instruments']),
      ('title_instrument_tracts',  'Users see own title instrument tracts',  array['instrument_id:title_instruments']),
      ('title_canonical_tracts',   'Users see own title canonical tracts',   array[]::text[]),
      ('title_canonical_parties',  'Users see own title canonical parties',  array[]::text[]),
      ('title_party_aliases',      'Users see own title party aliases',      array['canonical_party_id:title_canonical_parties', 'source_instrument_party_id:title_instrument_parties']),
      ('title_claims',             'Users see own title claims',             array['canonical_asset_id:title_canonical_tracts', 'instrument_id:title_instruments', 'instrument_tract_id:title_instrument_tracts']),
      ('title_evidence',           'Users see own title evidence',           array[]::text[]),
      ('title_assessments',        'Users see own title assessments',        array[]::text[]),
      ('title_findings',           'Users see own title findings',           array['analysis_id:title_analyses'])
    ) as v(tbl, pol, parents)
  loop
    if to_regclass('public.' || r.tbl) is null or to_regclass('public.title_research_jobs') is null
       or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = r.tbl and column_name = 'job_id') then
      continue;
    end if;
    owner_expr := format(
      '(%1$I.run_id is not null or %1$I.job_id is not null)'
      ' and (%1$I.run_id is null or exists (select 1 from public.trrc_due_diligence_runs o where o.id = %1$I.run_id and o.user_id = auth.uid()))'
      ' and (%1$I.job_id is null or exists (select 1 from public.title_research_jobs o where o.id = %1$I.job_id and o.user_id = auth.uid()))', r.tbl);
    refs := '';
    foreach ref in array r.parents loop
      if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = r.tbl and column_name = split_part(ref, ':', 1))
         and to_regclass('public.' || split_part(ref, ':', 2)) is not null then
        refs := refs || format(' and (%1$I.%2$I is null or exists (select 1 from public.%3$I p where p.id = %1$I.%2$I))', r.tbl, split_part(ref, ':', 1), split_part(ref, ':', 2));
      end if;
    end loop;
    execute format('drop policy if exists %I on public.%I', r.pol, r.tbl);
    execute format('create policy %I on public.%I for all to authenticated using (%s) with check (%s%s)', r.pol, r.tbl, owner_expr, owner_expr, refs);
  end loop;

  -- 028 job rows that carry user_id: the row's user, its job and the rows it points at must all be the caller's.
  for r in
    select * from (values
      ('title_job_wells',               'Users see own title job wells',               array[]::text[]),
      ('title_documents',               'Users see own title documents',               array['well_id:title_job_wells']),
      ('title_well_tract_associations', 'Users see own title well tract associations', array['well_id:title_job_wells', 'canonical_tract_id:title_canonical_tracts']),
      ('title_search_log',              'Users see own title search log',              array[]::text[]),
      ('title_review_items',            'Users see own title review items',            array[]::text[]),
      ('title_analyses',                'Users see own title analyses',                array[]::text[])
    ) as v(tbl, pol, parents)
  loop
    if to_regclass('public.' || r.tbl) is null or to_regclass('public.title_research_jobs') is null then
      continue;
    end if;
    refs := '';
    foreach ref in array r.parents loop
      if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = r.tbl and column_name = split_part(ref, ':', 1))
         and to_regclass('public.' || split_part(ref, ':', 2)) is not null then
        refs := refs || format(' and (%1$I.%2$I is null or exists (select 1 from public.%3$I p where p.id = %1$I.%2$I))', r.tbl, split_part(ref, ':', 1), split_part(ref, ':', 2));
      end if;
    end loop;
    execute format('drop policy if exists %I on public.%I', r.pol, r.tbl);
    execute format(
      'create policy %1$I on public.%2$I for all to authenticated using (auth.uid() = %2$I.user_id)'
      ' with check (auth.uid() = %2$I.user_id and exists (select 1 from public.title_research_jobs o where o.id = %2$I.job_id and o.user_id = auth.uid())%3$s)',
      r.pol, r.tbl, refs);
  end loop;

  -- A research job's latest analysis must be one of the caller's analyses.
  if to_regclass('public.title_research_jobs') is not null and to_regclass('public.title_analyses') is not null then
    drop policy if exists "Users see own title research jobs" on public.title_research_jobs;
    create policy "Users see own title research jobs" on public.title_research_jobs for all to authenticated
      using (auth.uid() = user_id)
      with check (auth.uid() = user_id and (title_research_jobs.latest_analysis_id is null or exists (
        select 1 from public.title_analyses p where p.id = title_research_jobs.latest_analysis_id)));
  end if;

  -- 023: a petrophysical result may only cite one of the caller's own log files.
  if to_regclass('public.petrophysical_results') is not null and to_regclass('public.well_log_files') is not null then
    drop policy if exists "Users see own petrophysical results" on public.petrophysical_results;
    create policy "Users see own petrophysical results" on public.petrophysical_results for all to authenticated
      using (exists (select 1 from public.trrc_due_diligence_runs o where o.id = petrophysical_results.run_id and o.user_id = auth.uid()))
      with check (exists (select 1 from public.trrc_due_diligence_runs o where o.id = petrophysical_results.run_id and o.user_id = auth.uid())
        and (petrophysical_results.log_file_id is null or exists (select 1 from public.well_log_files p where p.id = petrophysical_results.log_file_id)));
  end if;
end $$;

-- ── 4. 003: the legacy documents bucket is per-user ──────────────────────────────────────────────────────────
-- Objects are stored as <user id>/<file> (006). No current app code reads or writes this bucket.
do $$
begin
  if to_regclass('storage.objects') is not null then
    drop policy if exists "documents anon insert" on storage.objects;
    drop policy if exists "documents anon select" on storage.objects;
    drop policy if exists "documents authenticated insert" on storage.objects;
    create policy "documents authenticated insert" on storage.objects for insert to authenticated
      with check (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text);
    drop policy if exists "documents authenticated select" on storage.objects;
    create policy "documents authenticated select" on storage.objects for select to authenticated
      using (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text);
  end if;
  -- 003 created the bucket private, but production had drifted to public = true (found 2026-12-08, 112 objects).
  -- A public bucket serves objects by URL with no policy check at all, so the policies above would not apply.
  if to_regclass('storage.buckets') is not null then
    update storage.buckets set public = false where id = 'documents' and public;
  end if;
end $$;

-- ── 5. 001 legacy tables: service-role only ──────────────────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array['owners', 'tracts', 'ownership_history', 'drilling_permits', 'leads'] loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I enable row level security', t);
      execute format('revoke all on table public.%I from anon, authenticated', t);
      execute format('grant select, insert, update, delete on table public.%I to service_role', t);
    end if;
  end loop;
end $$;

-- ── 6. profiles: created when absent, with a trial for every existing account ───────────────────────────────
-- Columns are exactly the ones the app reads and writes (app/api/activate-trial, lib/trial/trial-status.ts, and
-- before P0-B the permit-alert cron). Until 068 the app's pre-P0-B code upserts each user's own row with the user's
-- client (onboarding, /api/activate-trial), so a signed-in user may select, insert and update their own row only.
-- 068 then removes the insert and update policies and grants. Backfill: one row per auth.users id, trial starting
-- when this runs, status 'trialing'; new accounts start theirs through /api/activate-trial.
do $$
begin
  if to_regclass('public.profiles') is null and to_regclass('auth.users') is not null then
    create table public.profiles (
      id uuid primary key references auth.users(id) on delete cascade,
      trial_started_at timestamptz,
      subscription_status text,
      updated_at timestamptz not null default now()
    );
    alter table public.profiles enable row level security;
    revoke all on table public.profiles from public, anon, authenticated;
    grant select, insert, update on table public.profiles to authenticated;
    grant all on table public.profiles to service_role;
    create policy "Users read own profile" on public.profiles for select to authenticated using (id = auth.uid());
    create policy "Users insert own profile" on public.profiles for insert to authenticated with check (id = auth.uid());
    create policy "Users update own profile" on public.profiles for update to authenticated
      using (id = auth.uid()) with check (id = auth.uid());
    insert into public.profiles (id, trial_started_at, subscription_status, updated_at)
      select u.id, now(), 'trialing', now() from auth.users u
      on conflict (id) do nothing;
  end if;
end $$;

notify pgrst, 'reload schema';
