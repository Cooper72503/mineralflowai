-- Phase 0 P0-A: signed-in users can no longer write their own profiles or subscriptions rows.
--
-- DO NOT APPLY THIS FILE UNTIL P0-B'S CODE IS DEPLOYED AND LIVE IN PRODUCTION. Apply 067 first; apply 068 only
-- after the P0-B frontend (trial activation with the service role) is serving traffic. Before that,
-- /api/activate-trial writes public.profiles with the signed-in user's own client, and applying 068 early stops new
-- sign-ups from starting a trial. Phase 0's migrations end here: 067, then 068.
--
-- 067 creates public.profiles when a project has none (production had none); public.subscriptions was made in the
-- Supabase dashboard. This file assumes nothing about their columns and only touches them when they exist. Afterwards:
--  - profiles: RLS on; exactly one policy, a signed-in user reads the row whose id is theirs; no insert, update or
--    delete for anon or authenticated, so nobody can set their own subscription_status or trial_started_at.
--  - subscriptions: the same, keyed on user_id (read by /api/billing/status and /api/billing/portal with the user's
--    client; written only by the Stripe webhook and checkout with the service role).
--  - the service role keeps full access to both.
-- Any other policy found on either table (for example a dashboard template's "Public profiles are viewable by
-- everyone") is dropped, and its name is printed as a NOTICE so the change is visible in the SQL editor.
--
-- Idempotent. Rollback sketch (not applied): supabase/migrations/rollback/068_rollback.sql.

do $$
declare
  t record;
  p record;
begin
  for t in select * from (values ('profiles', 'id', 'Users read own profile'), ('subscriptions', 'user_id', 'Users read own subscription')) as v(tbl, owner_col, pol) loop
    if to_regclass('public.' || t.tbl) is null then
      raise notice '068: public.% does not exist; skipped', t.tbl;
      continue;
    end if;
    if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t.tbl and column_name = t.owner_col) then
      raise exception '068: public.% has no % column; stop and review this table by hand', t.tbl, t.owner_col;
    end if;
    execute format('alter table public.%I enable row level security', t.tbl);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t.tbl and policyname <> t.pol loop
      raise notice '068: dropping policy "%" on public.%', p.policyname, t.tbl;
      execute format('drop policy %I on public.%I', p.policyname, t.tbl);
    end loop;
    execute format('drop policy if exists %I on public.%I', t.pol, t.tbl);
    execute format('create policy %I on public.%I for select to authenticated using (%I = auth.uid())', t.pol, t.tbl, t.owner_col);
    execute format('revoke all on table public.%I from public, anon, authenticated', t.tbl);
    execute format('grant select on table public.%I to authenticated', t.tbl);
    execute format('grant all on table public.%I to service_role', t.tbl);
  end loop;
end $$;

notify pgrst, 'reload schema';
