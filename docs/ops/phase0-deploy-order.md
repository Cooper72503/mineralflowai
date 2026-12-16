# Phase 0 deploy order: P0-C, P0-A, P0-B

For Cooper, who decides and runs the deploy. Nothing here has been run against a live project. The migrations are 067
and 068; Phase 0 has no others.

| Step | What | Must come after |
|---|---|---|
| 0 | Run the pre-checks below (read-only) | |
| 1 | P0-C code (gas unit and price labels) | |
| 2 | P0-A code (server-only roll reads, owner redaction) | |
| 3 | Migration `067_tenant_isolation.sql`, then `supabase/ops/verify-tenant-isolation.sql` | step 2 live |
| 4 | P0-B code (session gate, trial and billing gate, activation, webhook, `ewa-proxy`) | |
| 5 | Migration `068_profiles_write_lockdown.sql`, then the verify SQL again | **step 4 live** |
| 6 | Delete the deployed `trrc-dd-execute` function (`phase0-edge-function.md`) | step 4 live |
| 7 | Smoke checks below | |

The three branches are stacked (P0-B contains P0-A, which contains P0-C), so steps 1, 2 and 4 can be one frontend
deploy: deploy the code, then 067, then 068. Two rules are fixed, whichever way it is done:

- **067 after P0-A's code.** The old code reads the county roll in a way 067 refuses.
- **068 after P0-B's code.** The old `/api/activate-trial` writes `profiles` as the signed-in user. Under 068 that
  is refused, and new sign-ups could not start a trial.

P0-B's code works on the database as it is before 068 and after it, so there is no window in which it is broken. CI
runs the real activation route, Stripe webhook and gate on both
(`frontend/app/api/activate-trial/__tests__/profiles-lockdown.db.test.ts`).

## Environment variables (names only)

| Variable | Used by | When unset |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | `/api/activate-trial` (new in P0-B), webhook, checkout, cron, roll reader | trial activation answers 500 |
| `STRIPE_WEBHOOK_SECRET` | `/api/billing/webhook` | 400, nothing written |
| `STRIPE_SECRET_KEY` | `/api/billing/*` | the webhook answers 200 and writes nothing |
| `CRON_SECRET` | `/api/cron/permit-alerts` | 401 |
| `TRRC_EWA_PROXY_SECRET` | `/api/trrc/ewa-proxy` | 503 |
| `MFAI_INTERNAL_USER_IDS` | P0-A owner redaction | nobody is staff |

Vercel preview deployments run a production build, so the fail-closed trial gate applies to them too.

## Pre-checks before step 4

Run in the Supabase SQL editor. They change nothing and return counts and settings, not rows of customer data.

```sql
-- P0-B pre-checks (read-only)
select '1 paid only by a hand-set profile; loses access' as check_name, count(*)::text as result
from public.profiles p left join public.subscriptions s on s.user_id = p.id
where p.subscription_status = 'active' and coalesce(s.status, '') not in ('active', 'trialing')
union all
select '2 Stripe customer but no stored status', count(*)::text
from public.subscriptions where stripe_customer_id is not null and coalesce(trim(status), '') = ''
union all
select '3 no trial yet, and a status that blocks starting one', count(*)::text
from public.profiles where trial_started_at is null and subscription_status is not null and subscription_status <> 'none'
union all
select '4 default of profiles.subscription_status', coalesce(max(column_default), 'none set')
from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'subscription_status'
union all
select '5 signed-in users may select from ' || t, has_table_privilege('authenticated', 'public.' || t, 'select')::text
from (values ('profiles'), ('subscriptions')) as v(t)
union all
select '6 RLS and read policies on ' || c.relname, c.relrowsecurity::text || ', ' ||
  (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.cmd in ('SELECT', 'ALL'))::text
from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('profiles', 'subscriptions')
order by 1;
```

How to read it:

1. **Should be 0.** Paid access now comes only from `subscriptions`. Anyone made "active" by hand in `profiles` (a comped
   or internal account) falls back to the 7-day trial clock and will usually be sent to `/trial-expired`.
2. **Compare with Stripe.** These are people who clicked checkout. Most never paid. Until P0-B the webhook ignored
   completed checkouts, so someone who did pay can be in this group, and would be treated as unpaid. After step 4,
   resend that customer's latest `checkout.session.completed` or `customer.subscription.updated` event from the Stripe
   dashboard; the row then fills in.
3. **Should be 0.** Activation starts a trial only when the status is empty or `none`. Anyone counted here would stay on
   the onboarding page.
4. **Should be `'none'` or none set.** Any other default would block every new sign-up in the same way.
5. **Both must be `true`.** If either is `false`, the gate cannot read the account and every signed-in user is sent to
   `/account-check`. 068 grants both.
6. **RLS on needs at least one read policy.** With RLS on and no policy on `subscriptions`, paying users look unpaid
   until 068 adds the policy. If so, apply 068 straight after step 4.

## Smoke checks (step 7)

- Signed out: `/dashboard` goes to `/login`; `/api/trrc/due-diligence` answers 401; `/`, `/pricing` and `/login` load.
- A new test sign-up starts a trial and reaches `/dashboard`. Calling `/api/activate-trial` again returns the same
  `trial_started_at` with `already_active: true`.
- A paying account reaches `/dashboard`.
- The Stripe dashboard shows the webhook endpoint still answering 200, and 400 for an unsigned request.
- The Vercel cron log shows `/api/cron/permit-alerts` answering 200.
- `supabase/ops/verify-tenant-isolation.sql` shows no `REVIEW` row that is not already explained.

## Rollback

- **P0-B code, 068 not applied:** redeploy the previous build. Nothing else is needed.
- **P0-B code, 068 applied:** run `supabase/migrations/rollback/068_rollback.sql` **first**, then redeploy. In the other
  order new sign-ups cannot start a trial. The rollback lets users write their own `profiles` row again, so prefer
  fixing forward.
- **068 alone:** not needed; P0-B's code works with or without it.
- **067:** `rollback/067_rollback.sql` restores service by re-opening what 067 closed. Emergency only.
- **P0-A or P0-C code:** redeploy the previous build. P0-A's code must not be rolled back while 067 is applied.
- Trials started and subscription rows written while P0-B was live stay valid after a rollback.
