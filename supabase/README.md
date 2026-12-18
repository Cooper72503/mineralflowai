# Supabase setup

## Migrations

Run the SQL in `migrations/` in order in the Supabase Dashboard (**SQL Editor**) or via the Supabase CLI:

- `001_initial_schema.sql` – base tables
- `002_documents_upload_schema.sql` – documents table columns for uploads (file_name, document_type, county, storage_path)
- `003_storage_documents_bucket.sql` – creates the **documents** storage bucket and RLS policies for uploads. Run this for the /documents upload flow to work.
- `011_document_extractions_structured_data.sql` – add `structured_data` JSONB column (legacy `structured_json` still supported)
- `067_tenant_isolation.sql` – Phase 0 P0-A tenant isolation and mineral-owner data lockdown (see below). Since P0-B it also creates `profiles` when the project has none, with a 7-day trial for every existing account.
- `068_profiles_write_lockdown.sql` – Phase 0 P0-A: users can read but no longer write their own `profiles` and `subscriptions` rows. **Do not apply until P0-B's code is deployed and live.** Phase 0's migrations end at 068.

`rollback/` holds rollback sketches. They are never applied by tests or deploys.

## Storage bucket for documents

The app uploads files to a bucket named **documents**. Run `003_storage_documents_bucket.sql` to create the bucket and policies. Or create the bucket in Dashboard → Storage and add RLS policies on **storage.objects** for INSERT and SELECT with `bucket_id = 'documents'`.

After the bucket and policies exist, the `/documents` page can upload PDF and CSV files and list them from the `documents` table. (Since 067 each signed-in user reads and writes only their own folder, `<user id>/...`, and anon has no access. No current page uses this bucket.)

## Phase 0 P0-A: tenant isolation and owner data

Rules (Cooper, 2026-12-04): no signed-in user can read, change or delete another account's data; mineral-owner names and mailing addresses from the county appraisal rolls are internal only, with no customer access.

- **067** drops 015's global reads of completed documents and extractions; makes `mineral_roll_imports` and `mineral_roll_interests` server-only (no privileges for anon or authenticated, read policies of 038 and 061 dropped, 061's `mineral_roll_access()` dropped); keeps every run/job child row under the caller's own run, job and referenced rows; limits the legacy `documents` bucket to the caller's folder; makes the unused 001 tables service-role only. Every section is guarded (`to_regclass`, column checks) and idempotent.
- **067 section 6** (added in P0-B, Cooper 2026-12-17): when `public.profiles` does not exist (production had none), creates it with the columns the app uses (`id` referencing `auth.users` on delete cascade, `trial_started_at`, `subscription_status`, `updated_at`), RLS letting a signed-in user read, insert and update only their own row (the pre-P0-B code writes it with the user's client), no anon access, and one row per existing `auth.users` id with `trial_started_at = now()` and `'trialing'`. It runs only on creation, so an existing table is left alone and a re-run never re-opens what 068 closed.
- **068** enables RLS on `profiles` and `subscriptions` (when they exist), leaves exactly one select-own policy on each (`id = auth.uid()` / `user_id = auth.uid()`), drops any other policy (printed as a NOTICE), revokes insert/update/delete from anon and authenticated, and keeps the service role's access.
- **Code:** the county roll is read only through `frontend/lib/trrc/ownership/roll-access.ts` (service-role client, server side) and leaves the server only through `frontend/lib/trrc/ownership/redact.ts`: viewers who are not internal staff see "Owner 1", "Owner 2" ... with each owner's decimal interest and interest type, and nothing else from the roll's owner columns: care-of, account numbers, acres and market values (owner and tract) are removed, and owner number, mailing address, city/state/zip and privacy code are never read. Every PDF that shows these labels prints a one-line note saying names are withheld. Internal staff see everything; they are the user ids in the server environment variable `MFAI_INTERNAL_USER_IDS` (`frontend/lib/auth/internal-staff.ts`). Cooper decided (2026-12-10) it holds only his own user id; the value is set in the deployment environment and is never committed to this public repository. Unset or empty means nobody is staff. Each tract's share of lease production is still computed from the tracts' market values before redaction, so the share (a ratio) is visible to customers while the values are not.

### Deploy order

1. Deploy the frontend that reads the roll with the service role (it needs `SUPABASE_SERVICE_ROLE_KEY`, which the server already uses). Then apply `067_tenant_isolation.sql`.
2. **P0-B's code goes live only after 067** (067 creates `profiles` where it is missing, as in production; P0-B reads it to decide access). Set `MFAI_INTERNAL_USER_IDS` before P0-B's code goes live. Full sequence: `docs/ops/phase0-deploy-order.md`.
3. **068 goes live only after P0-B's code is live.** Apply `068_profiles_write_lockdown.sql` only once the P0-B frontend is deployed and serving traffic. Until then `/api/activate-trial` writes `profiles` with the user's own client, and applying 068 early would stop new sign-ups from starting a trial. Phase 0's migrations are 067 and 068; there is no later Phase 0 migration.
4. 067 needs nothing from 044-050 or 060-062. If any of them is applied after 067 (for example 061 recreating its policy), re-run `067_tenant_isolation.sql`; it is idempotent.
5. Rollback sketches (not applied): `migrations/rollback/067_rollback.sql`, `migrations/rollback/068_rollback.sql`.
5. After each apply, run `ops/verify-tenant-isolation.sql` in the SQL editor (read-only catalog queries). Every row should say `ok`; a `REVIEW` row is drift from the inventory below.

### `profiles` and `subscriptions`

`subscriptions` was created in the Supabase dashboard; no migration creates it. Production had no `profiles` table at all (read-only pre-checks, 2026-12-17), so 067 creates it when absent; elsewhere a dashboard-made `profiles` is left as it is and 068 locks it down. The app uses `profiles(id, trial_started_at, subscription_status, updated_at)` and `subscriptions(user_id, stripe_customer_id, stripe_subscription_id, status, plan, current_period_end, cancel_at_period_end, updated_at)`. 068 makes no assumption about any other column.

## Tests

- `tests/rls-harness.mjs` builds a disposable database shaped like a Supabase project, then applies every migration in order as role `postgres`. Before any migration it reproduces Supabase's default privileges (`grant all on tables, sequences, functions` in `public` to anon, authenticated and service_role), the roles, `auth.users`, `auth.uid()` / `auth.role()` / `auth.jwt()` and the storage tables, so a missing `revoke` is caught. Helpers: `asUser(uid, fn)`, `asAnon(fn)`, `asService(fn)`. It starts from production's shape by default (no `profiles`; `subscriptions` with production's columns, RLS on and one own-row read policy); `shape: "drift"` instead starts from stubs of both tables with the worst plausible policy drift.
- `tests/tenant-isolation.mjs` is the matrix: for every tenant table, user B cannot read, update or delete user A's rows or write rows tied to A's data, anon sees nothing and the service role sees everything; 015 reads are gone; the roll is permission-denied (42501) for anon and authenticated; every security-definer function's execute grants; profiles/subscriptions self-escalation; no relation a customer or anon can read holds a sentinel owner string; 067/068 are idempotent and apply without 044-062. `--through=62 --expect-failures` shows the same matrix failing on the schema before 067/068. `--shape=drift` runs it from the drift stubs instead of production's shape; CI runs both.
- `tests/pg-wire.mjs` is a dependency-free PostgreSQL client used when the harness runs against a local server.

Run against pglite (as CI does) or a local, disposable PostgreSQL server (for example a `public.ecr.aws/supabase/postgres` container started only for this; never a hosted project):

```sh
node supabase/tests/tenant-isolation.mjs /path/to/@electric-sql/pglite/dist/index.js
RLS_PG_URL=postgres://<superuser>:<password>@127.0.0.1:<port>/postgres node supabase/tests/tenant-isolation.mjs
# the frontend's database-backed owner-PII test uses the same harness:
cd frontend && PGLITE_PATH=/path/to/@electric-sql/pglite/dist/index.js npx vitest run lib/trrc/ownership/__tests__/pii-sentinel.db.test.ts
```

**What this proves and what it does not.** pglite and a local server prove the migration files' logic on real PostgreSQL roles and policies. They do not prove the live project matches the files: the live project can drift (`profiles` and `subscriptions` exist only in the dashboard, and so may the `trrc-due-diligence` bucket). Use `ops/verify-tenant-isolation.sql` for the live project.

## RLS inventory

One row per table created in `migrations/`, plus `profiles` and `subscriptions`, as the schema stands after 067 and 068. `anon` / `authenticated` are table privileges (`ALL` = select, insert, update and delete, Supabase's default; `S` = select; `SI` = select and insert; `none`); RLS policies decide which rows those privileges reach. Scope: `tenant` = rows belong to one account; `shared-public` = public reference data every signed-in user reads; `service-only` = server code with the service role only. `frontend/lib/supabase/__tests__/rls-inventory.test.ts` fails when a table created in a migration has no row here.

<!-- rls-inventory:start -->
| Table | Migration | RLS | Policies (after 067/068) | anon | authenticated | Scope |
|---|---|---|---|---|---|---|
| `owners` | 001 | on | none (067: RLS on, service role only) | none | none | service-only |
| `tracts` | 001 | on | none (067) | none | none | service-only |
| `documents` | 001 | on | `documents_authenticated_{select,insert,update,delete}`: owner `auth.uid() = user_id` (005). 015 global read dropped (067) | ALL | ALL | tenant |
| `ownership_history` | 001 | on | none (067) | none | none | service-only |
| `drilling_permits` | 001 | on | none (067) | none | none | service-only |
| `leads` | 001 | on | none (067) | none | none | service-only |
| `document_extractions` | 009 | on | `document_extractions_{select,delete}_own`: owner; `_insert_own`/`_update_own`: owner and own document (067). 015 global read dropped (067) | ALL | ALL | tenant |
| `alerts` | 016 | on | `alerts_{select,insert,update,delete}_own`: owner | ALL | ALL | tenant |
| `trrc_due_diligence_runs` | 019 | on | `Users see own runs` (all): owner | ALL | ALL | tenant |
| `trrc_resolved_entities` | 019 | on | `Users see own entities` (all): run owner (`trrc_due_diligence_runs.user_id = auth.uid()`) | ALL | ALL | tenant |
| `trrc_source_attempts` | 019 | on | `Users see own source attempts` (all): run owner (`trrc_due_diligence_runs.user_id = auth.uid()`) | ALL | ALL | tenant |
| `trrc_due_diligence_findings` | 019 | on | `Users see own findings` (all): run owner (`trrc_due_diligence_runs.user_id = auth.uid()`) | ALL | ALL | tenant |
| `trrc_production_monthly` | 019 | on | `Users see own production` (all): run owner (`trrc_due_diligence_runs.user_id = auth.uid()`) | ALL | ALL | tenant |
| `geology_offsets` | 023 | on | `Users see own geology offsets` (all): run owner (`trrc_due_diligence_runs.user_id = auth.uid()`) | ALL | ALL | tenant |
| `geology_permits` | 023 | on | `Users see own geology permits` (all): run owner (`trrc_due_diligence_runs.user_id = auth.uid()`) | ALL | ALL | tenant |
| `formation_tops` | 023 | on | `Users see own formation tops` (all): run owner (`trrc_due_diligence_runs.user_id = auth.uid()`) | ALL | ALL | tenant |
| `geology_surfaces` | 023 | on | `Users see own geology surfaces` (all): run owner (`trrc_due_diligence_runs.user_id = auth.uid()`) | ALL | ALL | tenant |
| `geology_assessments` | 023 | on | `Users see own geology assessments` (all): run owner (`trrc_due_diligence_runs.user_id = auth.uid()`) | ALL | ALL | tenant |
| `geology_findings` | 023 | on | `Users see own geology findings` (all): run owner (`trrc_due_diligence_runs.user_id = auth.uid()`) | ALL | ALL | tenant |
| `geology_evidence` | 023 | on | `Users see own geology evidence` (all): run owner (`trrc_due_diligence_runs.user_id = auth.uid()`) | ALL | ALL | tenant |
| `well_log_files` | 023 | on | `Users see own log files` (all): run owner (`trrc_due_diligence_runs.user_id = auth.uid()`) | ALL | ALL | tenant |
| `well_log_curves` | 023 | on | `Users see own log curves` (all): owner of the log file's run | ALL | ALL | tenant |
| `petrophysical_results` | 023 | on | `Users see own petrophysical results` (all): run owner; cited log file must be the caller's (067) | ALL | ALL | tenant |
| `permit_alert_subscriptions` | 024 | on | `permit_alert_subscriptions_{select,insert,update,delete}_own`: owner | ALL | ALL | tenant |
| `permit_alert_sent` | 024 | on | none (RLS on, no policy) | ALL | ALL | service-only |
| `operator_directory` | 025 | on | `operator_directory_select_authenticated`: `true` | ALL | ALL | shared-public |
| `basin_operators` | 026 | on | `basin_operators_select_authenticated`: `true` | ALL | ALL | shared-public |
| `permit_tracker_operator_excludes` | 026 | on | `operator_excludes_{select,insert,delete}_own`: owner | ALL | ALL | tenant |
| `title_instruments` | 027 | on | `Users see own title instruments` (all): every run/job reference that is set is the caller's, and referenced title rows are visible to the caller (067) | ALL | ALL | tenant |
| `title_instrument_parties` | 027 | on | `Users see own title instrument parties` (all): every run/job reference that is set is the caller's, and referenced title rows are visible to the caller (067) | ALL | ALL | tenant |
| `title_instrument_tracts` | 027 | on | `Users see own title instrument tracts` (all): every run/job reference that is set is the caller's, and referenced title rows are visible to the caller (067) | ALL | ALL | tenant |
| `title_canonical_tracts` | 027 | on | `Users see own title canonical tracts` (all): every run/job reference that is set is the caller's, and referenced title rows are visible to the caller (067) | ALL | ALL | tenant |
| `title_canonical_parties` | 027 | on | `Users see own title canonical parties` (all): every run/job reference that is set is the caller's, and referenced title rows are visible to the caller (067) | ALL | ALL | tenant |
| `title_party_aliases` | 027 | on | `Users see own title party aliases` (all): every run/job reference that is set is the caller's, and referenced title rows are visible to the caller (067) | ALL | ALL | tenant |
| `title_claims` | 027 | on | `Users see own title claims` (all): every run/job reference that is set is the caller's, and referenced title rows are visible to the caller (067) | ALL | ALL | tenant |
| `title_bulk_imports` | 027 | on | `Users see own title bulk imports` (all): run owner (`trrc_due_diligence_runs.user_id = auth.uid()`) | ALL | ALL | tenant |
| `title_evidence` | 027 | on | `Users see own title evidence` (all): every run/job reference that is set is the caller's (067) | ALL | ALL | tenant |
| `title_assessments` | 027 | on | `Users see own title assessments` (all): every run/job reference that is set is the caller's (067) | ALL | ALL | tenant |
| `title_findings` | 027 | on | `Users see own title findings` (all): every run/job reference that is set is the caller's; analysis visible to the caller (067) | ALL | ALL | tenant |
| `title_research_jobs` | 028 | on | `Users see own title research jobs` (all): owner; latest analysis must be the caller's (067) | ALL | ALL | tenant |
| `title_job_wells` | 028 | on | `Users see own title job wells` (all): owner; writes only under the caller's own job (067) | ALL | ALL | tenant |
| `title_documents` | 028 | on | `Users see own title documents` (all): owner; writes only under the caller's own job; well must be the caller's (067) | ALL | ALL | tenant |
| `title_well_tract_associations` | 028 | on | `Users see own title well tract associations` (all): owner; writes only under the caller's own job; well and tract must be the caller's (067) | ALL | ALL | tenant |
| `title_search_log` | 028 | on | `Users see own title search log` (all): owner; writes only under the caller's own job (067) | ALL | ALL | tenant |
| `title_review_items` | 028 | on | `Users see own title review items` (all): owner; writes only under the caller's own job (067) | ALL | ALL | tenant |
| `title_analyses` | 028 | on | `Users see own title analyses` (all): owner; writes only under the caller's own job (067) | ALL | ALL | tenant |
| `title_document_extractions` | 028 | on | `Users see own title document extractions` (all): owner | ALL | ALL | tenant |
| `trrc_portfolio_records` | 034 | on | `portfolio_owner_read`, `portfolio_owner_insert`: `user_id = auth.uid()` | none | SI | tenant |
| `trrc_packages` | 036 | on | `package_owner_read`: owner (writes through `enqueue_api_package` / service role) | none | S | tenant |
| `trrc_mineral_position_reviews` | 037 | on | `mineral_position_owner_read`: owner (writes through `save_reviewed_mineral_position`) | none | S | tenant |
| `mineral_roll_imports` | 038 | on | none: 038 read policy dropped (067) | none | none | service-only (owner data) |
| `mineral_roll_interests` | 038 | on | none: 038 and 061 read policies and `mineral_roll_access()` dropped (067) | none | none | service-only (owner PII) |
| `eia_price_snapshots` | 040 | on | `eia_snapshots_read`: `true` | none | S | shared-public |
| `trrc_package_sales_statements` | 043 | on | `sales_statement_owner_read`: owner | none | S | tenant |
| `mineral_finder_jobs` | 044 | on | `finder_owner_read`: owner (writes through `enqueue_mineral_finder` / service role) | none | S | tenant |
| `mineral_finder_snapshots` | 044 | on | none (RLS on, no policy) | none | none | service-only |
| `mineral_finder_wells` | 044 | on | none (RLS on, no policy) | none | none | service-only |
| `brain_operators` | 045 | on | none (RLS on, no policy) | none | none | service-only |
| `brain_investigations` | 045 | on | `brain_owner_read`: owner (writes through `enqueue_brain_investigation` / service role) | none | S | tenant |
| `trrc_well_log_lists` | 048 | on | `well log lists read`: `true` | ALL | ALL | shared-public |
| `trrc_well_logs` | 048 | on | `well log catalog read`: `true` | ALL | ALL | shared-public |
| `log_library_files` | 048 | on | `log library read`: `owner_id is null or owner_id = auth.uid()` | ALL | ALL | shared-public (owner_id null) / tenant (owner_id set) |
| `discovery_campaigns` | 049 | on | `discovery_campaign_owner_read`: owner (writes through `enqueue_discovery_campaign` / service role) | none | S | tenant |
| `discovery_candidates` | 049 | on | `discovery_candidate_owner_read`: owner (service role writes) | none | S | tenant |
| `discovery_screen_batches` | 060 | on | none (RLS on, no policy) | none | none | service-only |
| `profiles` | 067 (when absent; elsewhere dashboard) | on | `Users read own profile` (select): `id = auth.uid()`; 067's own-row insert/update policies and every other policy dropped (068) | none | S | tenant (written by the service role after P0-B) |
| `subscriptions` | none (dashboard) | on | `Users read own subscription` (select): `user_id = auth.uid()`; every other policy dropped (068) | none | S | tenant (written by the Stripe webhook, service role) |
<!-- rls-inventory:end -->

Storage buckets (policies on `storage.objects`):

| Bucket | Migration | Rule after 067 | Scope |
|---|---|---|---|
| `documents` | 003, 006, 067 | authenticated select/insert/delete only in `<auth.uid()>/...`; no anon access | tenant (legacy; unused by the current app) |
| `title-documents` | 028 | authenticated select/insert/delete only in `<auth.uid()>/...` | tenant |
| `brain-documents` | 045 | authenticated select only in `<auth.uid()>/...`; the worker writes with the service role | tenant |
| `brain-uploads` | 046 | authenticated select/insert/delete only in `<auth.uid()>/...` (insert also needs `brain_access()`) | tenant |
| `well-logs` | 048 | authenticated select in `public/...` or `<auth.uid()>/...` | shared-public / tenant |
| `trrc-due-diligence` | none (dashboard) | read by the server with the service role (signed URLs); policies unknown to the repo | check with `ops/verify-tenant-isolation.sql` |

Customer-callable security-definer functions (identity always from `auth.uid()`): `enqueue_api_package`, `retry_api_package`, `save_reviewed_mineral_position`, `enqueue_mineral_finder`, `brain_access`, `enqueue_brain_investigation`, `enqueue_discovery_campaign`, `discovery_access`. Service-role only: `finish_api_package`, `claim_mineral_finder`, `finish_mineral_finder`, `claim_brain_investigation`, `finish_brain_investigation`, `claim_discovery_campaign`, `enqueue_campaign_investigation`, `finish_discovery_campaign`.
