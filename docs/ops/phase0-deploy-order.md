# Phase 0 deploy order: P0-C, P0-A, P0-B

For Cooper, who decides and runs the deploy. Nothing here has been run against a live project by Claude Code. The
migrations are 067 and 068; Phase 0 has no others. P0-C is already live.

| Step | What | Must come after |
|---|---|---|
| 0 | Run the pre-checks below (read-only) | |
| 1 | Set `MFAI_INTERNAL_USER_IDS` in Vercel (production and preview) to Cooper's user id | |
| 2 | P0-A code (server-only roll reads, owner redaction) | |
| 3 | Migration `067_tenant_isolation.sql` (also creates `profiles` and starts every existing account's 7-day trial), then `supabase/ops/verify-tenant-isolation.sql` | step 2 live |
| 4 | P0-B code (session gate, trial and billing gate, activation, webhook, `ewa-proxy`) | **step 3**, and step 1 |
| 5 | Migration `068_profiles_write_lockdown.sql`, then the verify SQL again | **step 4 live** |
| 6 | Delete the deployed `trrc-dd-execute` function (`phase0-edge-function.md`) | step 4 live |
| 7 | Smoke checks below | |

The branches are stacked (P0-B contains P0-A, which contains P0-C). These rules are fixed:

- **067 after P0-A's code.** The old code reads the county roll in a way 067 refuses.
- **P0-B's code after 067.** Production has no `profiles` table until 067 creates it. P0-B reads it to decide access,
  and without it every account except staff is sent to `/account-check`.
- **068 after P0-B's code.** The old `/api/activate-trial` writes `profiles` as the signed-in user. Under 068 that is
  refused, and new sign-ups could not start a trial.
- **`MFAI_INTERNAL_USER_IDS` before P0-B's code.** Staff skip the trial and billing gate entirely; with the variable
  unset or empty nobody is staff, so Cooper would be gated like any customer.
- **067 and P0-B on the same day.** 067 starts every existing account's 7-day trial when it runs. P0-B's code is
  what enforces it; the old code shows the trial banner but does not use subscriptions.

Preferred: two frontend deploys (P0-A's code, then 067, then P0-B's code). If P0-A and P0-B must ship as one deploy,
apply 067 immediately before it: until the deploy is live, the old code's county-roll reads fail (ownership shows as
unavailable), which is the smaller gap. Never deploy P0-B's code before 067.

Between 067 and P0-B the old code keeps working: each account's own row is readable and writable by that account
only, and new sign-ups create their row through the old onboarding. 068 then removes those user writes.

CI runs this sequence on one database shaped like production (`production's sequence` in
`frontend/app/api/activate-trial/__tests__/profiles-lockdown.db.test.ts`), plus the real activation route, Stripe
webhook and gate before and after 068, and the tenant matrix from production's shape and from a drifted one.

## What production showed (lead's read-only pre-checks, 2026-12-17)

- No `public.profiles` table. 067 section 6 creates it, with exactly the columns the app uses, and backfills one row
  per account (`trial_started_at` = when 067 runs, status `trialing`).
- `public.subscriptions` exists with RLS on and one read policy; signed-in users can select. Its rows for accounts
  that never paid have status `'free'`, which is not a Stripe status: P0-B treats it like an empty status, so those
  accounts get the trial clock, not a lapsed-plan redirect.

## Environment variables (names only)

| Variable | Used by | When unset |
|---|---|---|
| `MFAI_INTERNAL_USER_IDS` | P0-A owner redaction; P0-B staff bypass of the trial and billing gate | nobody is staff |
| `SUPABASE_SERVICE_ROLE_KEY` | `/api/activate-trial` (new in P0-B), webhook, checkout, cron, roll reader | trial activation answers 500 |
| `STRIPE_WEBHOOK_SECRET` | `/api/billing/webhook` | 400, nothing written |
| `STRIPE_SECRET_KEY` | `/api/billing/*` | the webhook answers 200 and writes nothing |
| `CRON_SECRET` | `/api/cron/permit-alerts` | 401 |
| `TRRC_EWA_PROXY_SECRET` | `/api/trrc/ewa-proxy` | 503 |

Vercel preview deployments run a production build, so the fail-closed trial gate applies to them too.

## Pre-checks (step 0, and again after step 3)

Run in the Supabase SQL editor. They change nothing, return counts and settings only, and work whether or not
`profiles` exists yet.

```sql
-- P0-B pre-checks (read-only; safe when public.profiles does not exist)
with q(check_name, result) as (
  select '0 profiles table exists', (to_regclass('public.profiles') is not null)::text
  union all
  select '1 paid only by a hand-set profile; loses access',
    case when to_regclass('public.profiles') is null then 'no profiles table' else
      (xpath('/row/n/text()', query_to_xml($q$select count(*) as n from public.profiles p left join public.subscriptions s on s.user_id = p.id
        where p.subscription_status = 'active' and coalesce(s.status, '') not in ('active', 'trialing')$q$, false, true, '')))[1]::text end
  union all
  select '2 Stripe customer but no Stripe status (empty or free)', count(*)::text
  from public.subscriptions where stripe_customer_id is not null and coalesce(trim(status), '') in ('', 'free')
  union all
  select '3 no trial yet, and a status that blocks starting one',
    case when to_regclass('public.profiles') is null then 'no profiles table' else
      (xpath('/row/n/text()', query_to_xml($q$select count(*) as n from public.profiles
        where trial_started_at is null and subscription_status is not null and subscription_status <> 'none'$q$, false, true, '')))[1]::text end
  union all
  select '4 default of profiles.subscription_status',
    case when to_regclass('public.profiles') is null then 'no profiles table' else coalesce((select column_default from information_schema.columns
      where table_schema = 'public' and table_name = 'profiles' and column_name = 'subscription_status'), 'none set') end
  union all
  select '5 signed-in users may select from ' || t, coalesce(has_table_privilege('authenticated', to_regclass('public.' || t), 'select')::text, 'no such table')
  from (values ('profiles'), ('subscriptions')) as v(t)
  union all
  select '6 RLS and read policies on ' || c.relname, c.relrowsecurity::text || ', ' ||
    (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.cmd in ('SELECT', 'ALL'))::text
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('profiles', 'subscriptions')
  union all
  select '7 subscriptions.user_id has a unique key', exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = to_regclass('public.subscriptions') and i.indisunique and i.indnkeyatts = 1 and a.attname = 'user_id')::text
)
select * from q order by 1;
```

How to read it:

0. **`false` before 067, `true` after.** P0-B's code must not go live while this is `false`.
1. **Should be 0** (or "no profiles table" before 067). Paid access comes only from `subscriptions`; anyone made
   "active" by hand in `profiles` falls back to the trial clock.
2. **Compare with Stripe.** Accounts that clicked checkout or never paid. Until P0-B the webhook ignored completed
   checkouts, so an account that did pay can be here and would be treated as unpaid. After step 4, resend that
   customer's latest `checkout.session.completed` or `customer.subscription.updated` event from the Stripe dashboard.
3. **Should be 0.** Activation starts a trial only when the status is empty or `none`; anyone counted here would stay
   on the onboarding page. (067's backfill sets `trialing` with a start date, so it adds nothing here.)
4. **`none set` (067's table) or `'none'`.** Any other default would stop new sign-ups from starting a trial.
5. **Both `true`** once `profiles` exists. If `subscriptions` is `false`, every account except staff goes to
   `/account-check`.
6. **RLS on with at least one read policy on each.** After 068 each has exactly one.
7. **Should be `true`.** The webhook and checkout upsert on `user_id`; without a unique key those writes fail.

After step 3 and before step 5 the verify SQL marks `profiles` `REVIEW` (signed-in users can still insert and update
their own row, by design until 068). After step 5 it should be `ok`.

## Smoke checks (step 7)

- Signed out: `/dashboard` goes to `/login`; `/api/trrc/due-diligence` answers 401; `/`, `/pricing` and `/login` load.
- Cooper's account (staff) reaches `/dashboard`, `/billing` and every app page with no trial banner.
- An existing customer account reaches `/dashboard` with a trial banner of 7 days (6 if 067 ran more than a day ago).
- A new test sign-up goes to `/onboarding`, starts a trial and reaches `/dashboard`. Calling `/api/activate-trial`
  again returns the same `trial_started_at` with `already_active: true`.
- The Stripe dashboard shows the webhook endpoint answering 200, and 400 for an unsigned request.
- The Vercel cron log shows `/api/cron/permit-alerts` answering 200.
- `supabase/ops/verify-tenant-isolation.sql` shows no `REVIEW` row that is not already explained.

## Rollback

- **P0-B code, 068 not applied:** redeploy the previous build. The old code works with 067's `profiles`.
- **P0-B code, 068 applied:** run `supabase/migrations/rollback/068_rollback.sql` **first**, then redeploy. In the other
  order new sign-ups cannot start a trial. The rollback lets users write their own `profiles` row again, so prefer
  fixing forward.
- **068 alone:** not needed; P0-B's code works with or without it.
- **067:** `rollback/067_rollback.sql` restores service by re-opening what 067 closed. Emergency only. Never drop
  `profiles` while P0-B's code is live; it holds every account's trial start.
- **P0-A code:** redeploy the previous build, but not while 067 is applied.
- Trials started and subscription rows written while P0-B was live stay valid after a rollback.
