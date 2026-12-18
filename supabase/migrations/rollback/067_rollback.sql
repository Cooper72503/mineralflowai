-- ROLLBACK SKETCH for 067_tenant_isolation.sql. NOT APPLIED, and not part of any test run.
-- It restores the policies and grants 067 replaced, which re-opens what 067 closed. Use it only to restore service in
-- an emergency, then fix forward and re-apply 067. Run sections independently; each is guarded.

-- 1. 015 reads of completed documents and extractions; 009's original extraction write policies.
do $$ begin
  if to_regclass('public.documents') is not null then
    drop policy if exists "documents_authenticated_select_completed_global" on public.documents;
    create policy "documents_authenticated_select_completed_global" on public.documents for select to authenticated using (status = 'completed');
  end if;
  if to_regclass('public.document_extractions') is not null then
    drop policy if exists "document_extractions_select_for_completed_documents" on public.document_extractions;
    create policy "document_extractions_select_for_completed_documents" on public.document_extractions for select to authenticated
      using (exists (select 1 from public.documents d where d.id = document_extractions.document_id and d.status = 'completed'));
    drop policy if exists "document_extractions_insert_own" on public.document_extractions;
    create policy "document_extractions_insert_own" on public.document_extractions for insert to authenticated with check (auth.uid() = user_id);
    drop policy if exists "document_extractions_update_own" on public.document_extractions;
    create policy "document_extractions_update_own" on public.document_extractions for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
  end if;
end $$;

-- 2. Mineral rolls: back to 061's state (imports readable by every signed-in account; interests by Brain operators).
--    Requires brain_operators (045). The frontend no longer calls mineral_roll_access(); it reads with the service role.
do $$ begin
  if to_regclass('public.mineral_roll_imports') is not null then
    grant select on public.mineral_roll_imports to authenticated;
    drop policy if exists "Signed-in users read mineral roll imports" on public.mineral_roll_imports;
    create policy "Signed-in users read mineral roll imports" on public.mineral_roll_imports for select to authenticated using (true);
  end if;
end $$;
-- Then apply supabase/migrations/061_mineral_roll_owner_containment.sql again, after: grant select on public.mineral_roll_interests to authenticated;

-- 3. Title, run and log-file child policies: re-run section 10 of 028_title_chain_research_jobs.sql for the 027 tables, and
--    recreate each 028 job-table policy as "for all using (auth.uid() = user_id) with check (auth.uid() = user_id)",
--    "Users see own title research jobs" the same way, and 023's "Users see own petrophysical results" as
--    "for all using (exists (select 1 from trrc_due_diligence_runs r where r.id = run_id and r.user_id = auth.uid()))".

-- 4. Legacy documents bucket: re-run 003_storage_documents_bucket.sql (restores the anon and bucket-wide policies).

-- 5. 001 tables: only if the legacy backend needs them through the anon or authenticated key.
do $$ declare t text; begin
  foreach t in array array['owners', 'tracts', 'ownership_history', 'drilling_permits', 'leads'] loop
    if to_regclass('public.' || t) is not null then
      execute format('grant all on table public.%I to anon, authenticated', t);
      execute format('alter table public.%I disable row level security', t);
    end if;
  end loop;
end $$;

-- 6. profiles (created by 067 only when absent). Leave it in place: it holds every account's trial start, and P0-B's
--    code reads it (without it every signed-in user is sent to /account-check). Never drop it while P0-B is live.
--    Only if P0-B's code has been rolled back too and the table must go: drop table if exists public.profiles;
