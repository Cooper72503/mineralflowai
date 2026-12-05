-- Restores migration 038's read policy on mineral_roll_interests (every signed-in account reads owner rows).
drop policy if exists "Owner-data accounts read mineral roll interests" on public.mineral_roll_interests;
drop policy if exists "Signed-in users read mineral roll interests" on public.mineral_roll_interests;
create policy "Signed-in users read mineral roll interests" on public.mineral_roll_interests for select to authenticated using (true);
drop function if exists public.mineral_roll_access();
