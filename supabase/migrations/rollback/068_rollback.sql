-- ROLLBACK SKETCH for 068_profiles_write_lockdown.sql. NOT APPLIED, and not part of any test run.
-- Needed only if the P0-B code that activates trials with the service role is rolled back, so /api/activate-trial
-- writes public.profiles with the signed-in user's client again. This re-opens self-service writes to profiles,
-- including subscription_status; prefer rolling P0-B forward.
--
-- 068 prints every policy it drops as a NOTICE ("068: dropping policy ..."). Recreate from that list any policy that is
-- still wanted. The minimum the pre-P0-B trial flow needs:
grant insert, update on public.profiles to authenticated;
drop policy if exists "Users insert own profile" on public.profiles;
create policy "Users insert own profile" on public.profiles for insert to authenticated with check (id = auth.uid());
drop policy if exists "Users update own profile" on public.profiles;
create policy "Users update own profile" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
-- subscriptions needs no user write path: the Stripe webhook and checkout use the service role.
