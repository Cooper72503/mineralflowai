-- Containment until Phase 0's owner-data access controls (051) ship. Migration 038 let every signed-in account read
-- the mineral roll's owner rows (names, mailing addresses, interests); sign-up is open, so that exposed them to anyone.
-- Owner rows are now readable only by Brain operators; the service role bypasses RLS (worker report builder,
-- importer). mineral_roll_imports (county, tax year, source file) holds no owner data and stays readable.
-- Rollback: supabase/migrations/rollback/061_rollback.sql restores 038's policy. Phase 0's 051 should drop the
-- policy and function created here when it replaces them.

create or replace function public.mineral_roll_access() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(auth.jwt() ->> 'role', '') = 'service_role'
      or exists (select 1 from brain_operators where user_id = auth.uid());
$$;
revoke all on function public.mineral_roll_access() from public, anon;
grant execute on function public.mineral_roll_access() to authenticated, service_role;

drop policy if exists "Signed-in users read mineral roll interests" on public.mineral_roll_interests;
drop policy if exists "Owner-data accounts read mineral roll interests" on public.mineral_roll_interests;
create policy "Owner-data accounts read mineral roll interests" on public.mineral_roll_interests
  for select to authenticated using ((select public.mineral_roll_access()));
