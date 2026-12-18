/**
 * Tenant-isolation and owner-PII matrix (Phase 0 P0-A, acceptance criteria AC1-AC6 at the database level).
 *
 * Usage (a local, disposable PostgreSQL server; never a hosted Supabase project):
 *   RLS_PG_URL=postgres://<superuser>:<password>@127.0.0.1:<port>/postgres node supabase/tests/tenant-isolation.mjs
 *   node supabase/tests/tenant-isolation.mjs /path/to/@electric-sql/pglite/dist/index.js        (pglite backend)
 * Options:
 *   --through=62        apply migrations up to 062 only: the state before 067/068 (expected to FAIL).
 *   --expect-failures   with --through: exit 0 when failures are found (prints them), 1 when none are.
 *   --shape=drift       start from P0-A's worst-case profiles/subscriptions stubs instead of production's shape
 *                       (no profiles table, which 067 creates; see rls-harness.mjs).
 *
 * Users: A owns every seeded row; B is another signed-in customer; C is a Brain operator with discovery access.
 * All data is synthetic. Sentinel strings mark mineral-owner PII so any leak is detectable.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { openRlsDatabase, outcome, listMigrations, MIGRATIONS_DIR } from "./rls-harness.mjs";

const args = process.argv.slice(2);
const pglitePath = args.find(a => !a.startsWith("--"));
const throughArg = args.find(a => a.startsWith("--through="));
const through = throughArg ? Number(throughArg.split("=")[1]) : Infinity;
const expectFailures = args.includes("--expect-failures");
const shape = args.find(a => a.startsWith("--shape="))?.split("=")[1] ?? "production";

const A = "a0000000-0000-4000-8000-00000000000a";
const B = "b0000000-0000-4000-8000-00000000000b";
const C = "c0000000-0000-4000-8000-00000000000c";
const SENTINEL = {
  owner_number: "SENTINEL-OWNERNO-7F3A", owner_name: "SENTINEL-OWNER-7F3A", in_care_of: "SENTINEL-CAREOF-7F3A",
  mailing_address: "SENTINEL-MAIL-7F3A 100 EXAMPLE ST", mailing_city_state_zip: "TESTVILLE TX 00000 SENTINEL-CSZ-7F3A",
  mineral_account_number: "SENTINEL-ACCT-7F3A", privacy_code: "SENTINEL-PRIV-7F3A",
};

const results = [];
const record = (ac, name, pass, detail = "") => results.push({ ac, name, pass: !!pass, detail });
const denied = o => !o.ok && o.code === "42501";
const describe = o => o.ok ? `ok rows=${o.rows.length} affected=${o.affected}${o.rows[0]?.n !== undefined ? ` n=${o.rows[0].n}` : ""}` : `error ${o.code}: ${o.message}`;

const h = await openRlsDatabase({ through, pglitePath, shape });
console.log(`Backend: ${h.backend}; starting shape: ${shape}`);
console.log(`Migrations applied (${h.applied.length}): ${h.applied[0]} .. ${h.applied.at(-1)}`);

// ── Catalog: columns and primary keys, for generic seeding and row filters ─────────────────────────────────
const colRows = (await h.admin(`select table_schema, table_name, column_name, udt_name, is_nullable, column_default
  from information_schema.columns where table_schema in ('public','storage') order by ordinal_position`)).rows;
const columns = new Map();
for (const c of colRows) { const k = `${c.table_schema}.${c.table_name}`; if (!columns.has(k)) columns.set(k, []); columns.get(k).push(c); }
const pkRows = (await h.admin(`select n.nspname as s, c.relname as t, a.attname as col from pg_index i
  join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attnum = any(i.indkey)
  where i.indisprimary and n.nspname in ('public','storage') order by array_position(i.indkey::int2[], a.attnum)`)).rows;
const pks = new Map();
for (const p of pkRows) { const k = `${p.s}.${p.t}`; if (!pks.has(k)) pks.set(k, []); pks.get(k).push(p.col); }
const qualify = t => t.includes(".") ? t : `public.${t}`;
const hasTable = t => columns.has(qualify(t));
const hasColumn = (t, c) => (columns.get(qualify(t)) ?? []).some(x => x.column_name === c);

let serial = 0;
function synthetic(udt) {
  if (udt === "uuid") return randomUUID();
  if (/^(int2|int4|int8|numeric|float4|float8)$/.test(udt)) return 1;
  if (udt === "bool") return false;
  if (udt === "jsonb" || udt === "json") return {};
  if (udt.startsWith("_")) return "{}";
  if (udt === "date") return "2026-01-01";
  if (udt.startsWith("timestamp")) return "2026-01-01T00:00:00Z";
  return `TEST-${++serial}`;
}
const param = v => v === null || v === undefined ? null : typeof v === "object" ? JSON.stringify(v) : v;

/** Insert one row with every required column filled; returns the INSERT statement and its parameters. */
function insertSql(table, values) {
  const t = qualify(table);
  const cols = columns.get(t);
  if (!cols) throw new Error(`No table ${t}`);
  const v = { ...values };
  for (const c of cols) if (!(c.column_name in v) && c.is_nullable === "NO" && c.column_default === null) v[c.column_name] = synthetic(c.udt_name);
  const names = Object.keys(v);
  return { sql: `insert into ${t} (${names.map(n => `"${n}"`).join(", ")}) values (${names.map((_, i) => `$${i + 1}`).join(", ")}) returning *`, params: names.map(n => param(v[n])) };
}
async function seed(table, values) {
  const { sql, params } = insertSql(table, values);
  try { return (await h.admin(sql, params)).rows[0]; }
  catch (e) { throw new Error(`Seeding ${table} failed: ${e.message}`); }
}
/** WHERE clause selecting exactly these rows by primary key. */
function pkFilter(table, rows) {
  const keys = pks.get(qualify(table));
  if (!keys?.length) throw new Error(`${table} has no primary key`);
  const lit = v => v === null ? "null" : `'${String(v).replace(/'/g, "''")}'`;
  return `(${rows.map(r => `(${keys.map(k => `"${k}" = ${lit(r[k])}`).join(" and ")})`).join(" or ")})`;
}

// ── Seed: users, then every table, A's rows (plus B/C parents needed for cross-tenant writes) ──────────────
await h.admin(`insert into auth.users (id, email) values ('${A}', 'user-a@example.invalid'), ('${B}', 'user-b@example.invalid'), ('${C}', 'user-c@example.invalid')`);
const seeded = {};
const own = async (table, values) => { const row = await seed(table, values); (seeded[table] ??= []).push(row); return row; };

const p = {};
p.docA = await own("documents", { user_id: A, status: "completed", file_name: "TEST-A.pdf", storage_path: `${A}/test-a.pdf` });
p.docA2 = await seed("documents", { user_id: A, status: "completed", file_name: "TEST-A2.pdf", storage_path: `${A}/test-a2.pdf` });
p.docB = await seed("documents", { user_id: B, status: "completed", file_name: "TEST-B.pdf", storage_path: `${B}/test-b.pdf` });
await own("document_extractions", { user_id: A, document_id: p.docA.id, lessor: "TEST LESSOR A" });
p.exB = await seed("document_extractions", { user_id: B, document_id: p.docB.id, lessor: "TEST LESSOR B" });
await own("alerts", { user_id: A });
await own("permit_alert_subscriptions", { user_id: A, phone_number: "555-0100" });
await own("permit_tracker_operator_excludes", { user_id: A, org_number: "000001" });
p.runA = await own("trrc_due_diligence_runs", { user_id: A, original_input: "4200000001" });
p.runB = await seed("trrc_due_diligence_runs", { user_id: B, original_input: "4200000002" });
for (const t of ["trrc_resolved_entities", "trrc_source_attempts", "trrc_due_diligence_findings", "trrc_production_monthly",
  "geology_offsets", "geology_permits", "formation_tops", "geology_surfaces", "geology_assessments", "geology_findings", "geology_evidence"]) await own(t, { run_id: p.runA.id });
p.lfA = await own("well_log_files", { run_id: p.runA.id });
p.lfB = await seed("well_log_files", { run_id: p.runB.id });
await own("well_log_curves", { log_file_id: p.lfA.id });
await own("petrophysical_results", { run_id: p.runA.id, log_file_id: p.lfA.id });
await own("title_bulk_imports", { run_id: p.runA.id });
p.jobA = await own("title_research_jobs", { user_id: A, input_text: "4200000001" });
p.jobB = await seed("title_research_jobs", { user_id: B, input_text: "4200000002" });
p.wellA = await own("title_job_wells", { job_id: p.jobA.id, user_id: A, original_input: "4200000001", api10: "4200000001" });
p.wellB = await seed("title_job_wells", { job_id: p.jobB.id, user_id: B, original_input: "4200000002", api10: "4200000002" });
p.tdA = await own("title_documents", { job_id: p.jobA.id, user_id: A, well_id: p.wellA.id });
await own("title_document_extractions", { user_id: A });
p.ctA = await own("title_canonical_tracts", { job_id: p.jobA.id });
p.ctB = await seed("title_canonical_tracts", { job_id: p.jobB.id });
p.cpA = await own("title_canonical_parties", { job_id: p.jobA.id });
p.cpB = await seed("title_canonical_parties", { job_id: p.jobB.id });
p.analysisA = await own("title_analyses", { job_id: p.jobA.id, user_id: A, version: 1 });
p.analysisB = await seed("title_analyses", { job_id: p.jobB.id, user_id: B, version: 1 });
await h.admin(`update title_research_jobs set latest_analysis_id = '${p.analysisA.id}' where id = '${p.jobA.id}'`);
p.instA = await own("title_instruments", { job_id: p.jobA.id, document_id: p.tdA.id });
p.instB = await seed("title_instruments", { job_id: p.jobB.id });
p.itA = await own("title_instrument_tracts", { job_id: p.jobA.id, instrument_id: p.instA.id });
p.itB = await seed("title_instrument_tracts", { job_id: p.jobB.id, instrument_id: p.instB.id });
p.ipA = await own("title_instrument_parties", { job_id: p.jobA.id, instrument_id: p.instA.id, party_name: "TEST PARTY A", role: "grantor" });
await own("title_party_aliases", { job_id: p.jobA.id, canonical_party_id: p.cpA.id, source_instrument_party_id: p.ipA.id });
await own("title_claims", { job_id: p.jobA.id, instrument_id: p.instA.id, instrument_tract_id: p.itA.id, canonical_asset_id: p.ctA.id });
await own("title_evidence", { job_id: p.jobA.id });
await own("title_assessments", { job_id: p.jobA.id });
await own("title_findings", { job_id: p.jobA.id, analysis_id: p.analysisA.id });
await own("title_instruments", { run_id: p.runA.id }); // a legacy run-owned row
await own("title_well_tract_associations", { job_id: p.jobA.id, user_id: A, well_id: p.wellA.id, canonical_tract_id: p.ctA.id });
await own("title_search_log", { job_id: p.jobA.id, user_id: A });
await own("title_review_items", { job_id: p.jobA.id, user_id: A });
p.recA = await own("trrc_portfolio_records", { user_id: A, input_json: {}, record_json: {} });
p.pkgA = await own("trrc_packages", { user_id: A, request_key: randomUUID(), request_json: {}, members_json: [], status: "failed", record_id: p.recA.id });
await own("trrc_mineral_position_reviews", { user_id: A, job_id: p.jobA.id, api10: "4200000001", analysis_id: p.analysisA.id, position_json: {} });
await own("trrc_package_sales_statements", { package_id: p.pkgA.id, user_id: A, file_name: "TEST.pdf", file_sha256: "a".repeat(64), page_count: 1, rows_json: [] });
const has044 = hasTable("mineral_finder_jobs"), has045 = hasTable("brain_investigations"), has049 = hasTable("discovery_campaigns"), has060 = hasTable("discovery_screen_batches");
if (has044) await own("mineral_finder_jobs", { user_id: A, request_key: randomUUID(), request_json: {} });
if (has045) {
  p.invA = await own("brain_investigations", { user_id: A, request_key: randomUUID(), kind: "api", request_json: { kind: "api" }, title: "TEST" });
  await seed("brain_operators", { user_id: C, ...(hasColumn("brain_operators", "discovery_campaigns") ? { discovery_campaigns: true } : {}) });
}
if (has049) {
  p.campA = await own("discovery_campaigns", { user_id: A, request_key: randomUUID(), query: "TEST", spec_json: {} });
  await own("discovery_candidates", { campaign_id: p.campA.id, user_id: A, candidate_key: "TEST", rank: 1, opportunity_type: "infill", classification: "research_lead",
    rock_tier: "R5_none", cost_tier: "C_unknown", economics_status: "not_assessable", subject_json: {}, candidate_json: {}, investigation_id: p.invA?.id ?? null });
}
if (has060) await own("discovery_screen_batches", { campaign_id: p.campA.id, batch: 0, subject_keys: [], candidates_json: [] });
// Service-only and shared tables.
await own("permit_alert_sent", { status_number: "TEST-1", user_id: A });
if (has044) { await own("mineral_finder_snapshots", { cache_key: "TEST" }); await own("mineral_finder_wells", { api10: "4200000001", county: "GAINES" }); }
for (const t of ["owners", "tracts"]) await own(t, { name: t === "owners" ? "TEST OWNER A" : "TEST TRACT" });
await own("ownership_history", { tract_id: seeded.tracts[0].id, owner_id: seeded.owners[0].id });
await own("drilling_permits", { permit_number: "TEST-1" });
await own("leads", { tract_id: seeded.tracts[0].id, owner_id: seeded.owners[0].id });
await seed("operator_directory", { org_number: "000001", org_name: "TEST OPERATOR" });
await seed("basin_operators", { org_number: "000001", org_name: "TEST OPERATOR" });
await seed("eia_price_snapshots", { period: "2026-01", series: {} });
await seed("trrc_well_log_lists", { url: "https://example.invalid/list" });
await seed("trrc_well_logs", { id: "TEST-LOG", format: "las" });
await seed("log_library_files", { sha256: "b".repeat(64), name: "TEST.las", format: "las", source_kind: "other", source_detail: {} });
p.privateLog = await own("log_library_files", { sha256: "c".repeat(64), name: "TEST-PRIVATE.las", format: "las", source_kind: "operator", source_detail: {}, owner_id: A });
// Synthetic county roll with sentinel PII in every owner-identifying column.
p.rollImport = await own("mineral_roll_imports", { county: "TESTCOUNTY", tax_year: 2025, source_file_name: "TEST-ROLL.csv", source_sha256: "d".repeat(64), status: "complete" });
await own("mineral_roll_interests", { import_id: p.rollImport.id, county: "TESTCOUNTY", tax_year: 2025, rrc_lease_number: "12345", lease_name: "TEST LEASE", source_row: 2,
  decimal_interest: 0.5, interest_type: "royalty", ...SENTINEL });
// profiles (067 creates it in the production shape; a stub in the drift shape) and subscriptions.
if (hasTable("profiles")) { await own("profiles", { id: A }); await seed("profiles", { id: B }); }
await own("subscriptions", { user_id: A, status: "trialing", plan: "pro", stripe_customer_id: "cus_TEST_A" }); await seed("subscriptions", { user_id: B, status: "trialing" });
// Storage objects in each private bucket, in A's folder.
const buckets = ["documents", "title-documents", "brain-documents", "brain-uploads", "well-logs"];
for (const b of buckets) await h.admin(`insert into storage.buckets (id, name, public) values ('${b}', '${b}', false) on conflict (id) do nothing`);
const objectsA = [];
for (const b of buckets) objectsA.push((await h.admin(`insert into storage.objects (bucket_id, name, owner) values ('${b}', '${A}/test-a.bin', '${A}') returning *`)).rows[0]);

// ── Classification of every public table ─────────────────────────────────────────────────────────────────
// tenant: rows belong to one account. service: server-only. shared: public reference data (not changed here).
// inject: rows user B tries to write that tie a row to user A's data (each must be rejected).
const TENANT = {
  documents: { inject: [{ user_id: A }] },
  document_extractions: { inject: [{ user_id: A, document_id: p.docA2.id }, { user_id: B, document_id: p.docA2.id }] },
  alerts: { inject: [{ user_id: A }] },
  permit_alert_subscriptions: { inject: [{ user_id: A }] },
  permit_tracker_operator_excludes: { inject: [{ user_id: A, org_number: "000002" }] },
  trrc_due_diligence_runs: { inject: [{ user_id: A, original_input: "4200000003" }] },
  ...Object.fromEntries(["trrc_resolved_entities", "trrc_source_attempts", "trrc_due_diligence_findings", "trrc_production_monthly", "geology_offsets",
    "geology_permits", "formation_tops", "geology_surfaces", "geology_assessments", "geology_findings", "geology_evidence", "well_log_files", "title_bulk_imports"]
    .map(t => [t, { inject: [{ run_id: p.runA.id }] }])),
  well_log_curves: { inject: [{ log_file_id: p.lfA.id }] },
  petrophysical_results: { inject: [{ run_id: p.runA.id }, { run_id: p.runB.id, log_file_id: p.lfA.id }] },
  title_research_jobs: { inject: [{ user_id: A, input_text: "TEST" }, { user_id: B, input_text: "TEST", latest_analysis_id: p.analysisA.id }] },
  title_job_wells: { inject: [{ user_id: A, job_id: p.jobA.id }, { user_id: B, job_id: p.jobA.id, original_input: "TEST" }] },
  title_documents: { inject: [{ user_id: B, job_id: p.jobA.id }, { user_id: B, job_id: p.jobB.id, well_id: p.wellA.id }] },
  title_document_extractions: { inject: [{ user_id: A }] },
  title_well_tract_associations: { inject: [
    { user_id: B, job_id: p.jobA.id, well_id: p.wellB.id, canonical_tract_id: p.ctB.id },
    { user_id: B, job_id: p.jobB.id, well_id: p.wellA.id, canonical_tract_id: p.ctB.id },
    { user_id: B, job_id: p.jobB.id, well_id: p.wellB.id, canonical_tract_id: p.ctA.id }] },
  title_search_log: { inject: [{ user_id: B, job_id: p.jobA.id }] },
  title_review_items: { inject: [{ user_id: B, job_id: p.jobA.id }] },
  title_analyses: { inject: [{ user_id: B, job_id: p.jobA.id, version: 9 }] },
  title_instruments: { inject: [{ job_id: p.jobA.id }, { run_id: p.runA.id }, { run_id: p.runB.id, job_id: p.jobA.id }, { job_id: p.jobB.id, document_id: p.tdA.id }] },
  title_instrument_tracts: { inject: [{ job_id: p.jobA.id, instrument_id: p.instA.id }, { run_id: p.runB.id, job_id: p.jobA.id, instrument_id: p.instB.id }, { job_id: p.jobB.id, instrument_id: p.instA.id }] },
  title_instrument_parties: { inject: [{ run_id: p.runB.id, job_id: p.jobA.id, instrument_id: p.instB.id, role: "grantor" }, { job_id: p.jobB.id, instrument_id: p.instA.id, role: "grantor" }] },
  title_canonical_tracts: { inject: [{ job_id: p.jobA.id }, { run_id: p.runB.id, job_id: p.jobA.id }] },
  title_canonical_parties: { inject: [{ run_id: p.runB.id, job_id: p.jobA.id }] },
  title_party_aliases: { inject: [{ run_id: p.runB.id, job_id: p.jobA.id, canonical_party_id: p.cpB.id }, { job_id: p.jobB.id, canonical_party_id: p.cpA.id }] },
  title_claims: { inject: [{ run_id: p.runB.id, job_id: p.jobA.id, instrument_id: p.instB.id, instrument_tract_id: p.itB.id }, { job_id: p.jobB.id, instrument_id: p.instA.id, instrument_tract_id: p.itB.id }, { job_id: p.jobB.id, instrument_id: p.instB.id, instrument_tract_id: p.itB.id, canonical_asset_id: p.ctA.id }] },
  title_evidence: { inject: [{ run_id: p.runB.id, job_id: p.jobA.id }] },
  title_assessments: { inject: [{ run_id: p.runB.id, job_id: p.jobA.id }] },
  title_findings: { inject: [{ run_id: p.runB.id, job_id: p.jobA.id }, { job_id: p.jobB.id, analysis_id: p.analysisA.id }] },
  trrc_portfolio_records: { inject: [{ user_id: A, input_json: {}, record_json: {} }] },
  trrc_packages: { inject: [{ user_id: A, request_key: randomUUID(), request_json: {}, members_json: [] }] },
  trrc_mineral_position_reviews: { inject: [{ user_id: A, job_id: p.jobA.id, api10: "4200000001", analysis_id: p.analysisA.id, position_json: {} }] },
  trrc_package_sales_statements: { inject: [{ package_id: p.pkgA.id, user_id: A, file_name: "TEST.pdf", file_sha256: "e".repeat(64), page_count: 1, rows_json: [] }] },
  mineral_finder_jobs: { inject: [{ user_id: A, request_key: randomUUID(), request_json: {} }] },
  brain_investigations: { inject: [{ user_id: A, request_key: randomUUID(), kind: "api", request_json: { kind: "api" }, title: "TEST" }] },
  discovery_campaigns: { inject: [{ user_id: A, request_key: randomUUID(), query: "TEST", spec_json: {} }] },
  discovery_candidates: { inject: [{ campaign_id: p.campA?.id, user_id: A, candidate_key: "TEST2", rank: 1, opportunity_type: "infill", classification: "research_lead",
    rock_tier: "R5_none", cost_tier: "C_unknown", economics_status: "not_assessable", subject_json: {}, candidate_json: {} }] },
  // Production shape: 067's own-row policies (profiles) and production's own-row read policy (subscriptions) already
  // isolate tenants before 068. Drift shape: the stubs are wide open until 068.
  profiles: { inject: [{ id: A }], after: shape === "drift" ? 68 : undefined, ac: "AC5" },
  subscriptions: { inject: [{ user_id: A }], after: shape === "drift" ? 68 : undefined, ac: "AC5" },
};
const SERVICE_ONLY = ["permit_alert_sent", "mineral_finder_snapshots", "mineral_finder_wells", "brain_operators", "discovery_screen_batches",
  "mineral_roll_imports", "mineral_roll_interests", "owners", "tracts", "ownership_history", "drilling_permits", "leads"];
const SHARED = ["operator_directory", "basin_operators", "eia_price_snapshots", "trrc_well_log_lists", "trrc_well_logs", "log_library_files"];
const applied068 = h.applied.some(f => f.startsWith("068_"));

// Every table in the database is classified (a new table must be added here and to the README inventory).
const allTables = (await h.admin(`select tablename from pg_tables where schemaname = 'public' order by 1`)).rows.map(r => r.tablename);
const classified = new Set([...Object.keys(TENANT), ...SERVICE_ONLY, ...SHARED]);
const unclassified = allTables.filter(t => !classified.has(t));
record("AC1", "every public table is classified tenant / service-only / shared", unclassified.length === 0, unclassified.join(", "));

const count = async (run, table, filter) => outcome(run(`select count(*)::int as n from ${qualify(table)} where ${filter}`));
const zeroOrDenied = o => denied(o) || (o.ok && (o.rows[0]?.n ?? o.affected) === 0);

/**
 * B's attempted insert must be rejected for authorization (42501). Control: the same row is valid data, shown by
 * inserting it as the service role inside a transaction that is rolled back (A's own rows are removed first in that
 * transaction, so a one-row-per-account unique key does not mask the result).
 */
async function injection(ac, label, table, values) {
  const { sql, params } = insertSql(table, values);
  const asB = await h.asUser(B, db => outcome(db.query(sql, params)));
  const mine = seeded[table]?.length ? pkFilter(table, seeded[table]) : "false";
  const control = await h.asService(async db => {
    await db.exec("begin");
    try {
      await db.exec("savepoint clear_mine");
      try { await db.exec(`delete from ${qualify(table)} where ${mine}`); } catch { await db.exec("rollback to savepoint clear_mine"); }
      return await outcome(db.query(sql, params));
    }
    finally { await db.exec("rollback"); }
  });
  record(ac, `${label}: B's insert tying a row to A is rejected`, denied(asB) && control.ok, `B: ${describe(asB)}; service control: ${describe(control)}`);
}

// ── AC1: tenant matrix ───────────────────────────────────────────────────────────────────────────────────
for (const [table, spec] of Object.entries(TENANT)) {
  if (!hasTable(table)) { record("AC1", `${table}: present`, false, "table missing from this database"); continue; }
  const rows = seeded[table] ?? [];
  if (!rows.length) { record("AC1", `${table}: seeded`, false, "no rows seeded for A"); continue; }
  const ac = spec.ac ?? "AC1";
  if (spec.after === 68 && !applied068) continue; // profiles/subscriptions are AC5 and depend on 068
  const f = pkFilter(table, rows), n = rows.length;
  const bSel = await h.asUser(B, db => count(db.query.bind(db), table, f));
  record(ac, `${table}: B selects A's rows`, zeroOrDenied(bSel), describe(bSel));
  const keyCol = pks.get(qualify(table))[0];
  const bUpd = await h.asUser(B, db => outcome(db.query(`update ${qualify(table)} set "${keyCol}" = "${keyCol}" where ${f}`)));
  record(ac, `${table}: B updates A's rows`, zeroOrDenied(bUpd), describe(bUpd));
  const bDel = await h.asUser(B, db => outcome(db.query(`delete from ${qualify(table)} where ${f}`)));
  const still = (await h.admin(`select count(*)::int as n from ${qualify(table)} where ${f}`)).rows[0].n;
  record(ac, `${table}: B deletes A's rows`, zeroOrDenied(bDel) && still === n, `${describe(bDel)}; rows left ${still}/${n}`);
  for (const [i, v] of spec.inject.entries()) await injection(ac, `${table} #${i + 1}`, table, v);
  const anon = await h.asAnon(db => count(db.query.bind(db), table, f));
  record(ac, `${table}: anon selects A's rows`, zeroOrDenied(anon), describe(anon));
  const svc = await h.asService(db => count(db.query.bind(db), table, f));
  record(ac, `${table}: service_role sees all of A's rows`, svc.ok && svc.rows[0].n === n, describe(svc));
  const owner = await h.asUser(A, db => count(db.query.bind(db), table, f));
  record("AC7", `${table}: A still reads A's own rows`, owner.ok && owner.rows[0].n === n, describe(owner));
}

// A row cannot be moved into another account's job or run by update either.
{
  const wellB2 = await seed("title_job_wells", { job_id: p.jobB.id, user_id: B, original_input: "4200000004" });
  const move = await h.asUser(B, db => outcome(db.query(`update title_job_wells set job_id = $1 where id = $2`, [p.jobA.id, wellB2.id])));
  record("AC1", "title_job_wells: B moves own row into A's job", denied(move) || (move.ok && move.affected === 0), describe(move));
  const instB2 = await seed("title_instruments", { run_id: p.runB.id });
  const move2 = await h.asUser(B, db => outcome(db.query(`update title_instruments set job_id = $1 where id = $2`, [p.jobA.id, instB2.id])));
  record("AC1", "title_instruments: B attaches own run row to A's job", denied(move2) || (move2.ok && move2.affected === 0), describe(move2));
}

// Service-only tables: no read or write for signed-in users or anon; the service role reads.
for (const table of SERVICE_ONLY) {
  if (!hasTable(table)) continue;
  const rows = seeded[table] ?? [];
  const f = rows.length ? pkFilter(table, rows) : "true";
  for (const [who, run] of [["B", fn => h.asUser(B, fn)], ["C (Brain operator)", fn => h.asUser(C, fn)], ["anon", fn => h.asAnon(fn)]]) {
    const sel = await run(db => count(db.query.bind(db), table, f));
    record(table.startsWith("mineral_roll") ? "AC3" : "AC1", `${table} (service-only): ${who} reads`, zeroOrDenied(sel), describe(sel));
  }
  const expected = (await h.admin(`select count(*)::int as n from ${qualify(table)} where ${f}`)).rows[0].n;
  const svc = await h.asService(db => count(db.query.bind(db), table, f));
  record("AC1", `${table} (service-only): service_role reads`, svc.ok && expected > 0 && svc.rows[0].n === expected, describe(svc));
}

// Shared reference tables keep their read access and stay read-only for users.
for (const table of SHARED) {
  if (!hasTable(table)) continue;
  const sel = await h.asUser(B, db => outcome(db.query(`select count(*)::int as n from ${qualify(table)}`)));
  const expected = table === "log_library_files" ? 1 : (await h.admin(`select count(*)::int as n from ${qualify(table)}`)).rows[0].n;
  record("AC7", `${table} (shared): B reads the shared rows${table === "log_library_files" ? " only (not A's private file)" : ""}`, sel.ok && sel.rows[0].n === expected, describe(sel));
  const ins = await h.asUser(B, db => outcome(db.query(`delete from ${qualify(table)}`)));
  record("AC7", `${table} (shared): B cannot delete`, zeroOrDenied(ins), describe(ins));
}

// Storage: each private bucket is per-user.
for (const o of objectsA) {
  const f = `id = '${o.id}'`;
  const bSel = await h.asUser(B, db => count(db.query.bind(db), "storage.objects", f));
  record("AC1", `storage ${o.bucket_id}: B reads A's object`, zeroOrDenied(bSel), describe(bSel));
  const anon = await h.asAnon(db => count(db.query.bind(db), "storage.objects", f));
  record("AC1", `storage ${o.bucket_id}: anon reads A's object`, zeroOrDenied(anon), describe(anon));
  const bDel = await h.asUser(B, db => outcome(db.query(`delete from storage.objects where ${f}`)));
  record("AC1", `storage ${o.bucket_id}: B deletes A's object`, zeroOrDenied(bDel), describe(bDel));
  const put = await h.asUser(B, db => outcome(db.query(`insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3)`, [o.bucket_id, `${A}/planted.bin`, B])));
  record("AC1", `storage ${o.bucket_id}: B writes into A's folder`, denied(put), describe(put));
  const anonPut = await h.asAnon(db => outcome(db.query(`insert into storage.objects (bucket_id, name) values ($1, $2)`, [o.bucket_id, `${A}/anon.bin`])));
  record("AC1", `storage ${o.bucket_id}: anon writes`, denied(anonPut), describe(anonPut));
}
{
  const own = await h.asUser(A, db => count(db.query.bind(db), "storage.objects", `bucket_id = 'documents' and name = '${A}/test-a.bin'`));
  record("AC7", "storage documents: A still reads A's own object", own.ok && own.rows[0].n === 1, describe(own));
}

// ── AC2: completed documents (015) ─────────────────────────────────────────────────────────────────────────
{
  const bDocs = await h.asUser(B, db => outcome(db.query(`select id from documents where status = 'completed'`)));
  record("AC2", "B lists completed documents: only B's own", bDocs.ok && bDocs.rows.length === 1 && bDocs.rows[0].id === p.docB.id, describe(bDocs));
  const bEx = await h.asUser(B, db => outcome(db.query(`select id from document_extractions`)));
  record("AC2", "B lists extractions: only B's own", bEx.ok && bEx.rows.length === 1 && bEx.rows[0].id === p.exB.id, describe(bEx));
  const aDocs = await h.asUser(A, db => outcome(db.query(`select count(*)::int as n from documents`)));
  record("AC2", "A still lists A's own documents", aDocs.ok && aDocs.rows[0].n === 2, describe(aDocs));
  const policies = (await h.admin(`select policyname from pg_policies where policyname in ('documents_authenticated_select_completed_global','document_extractions_select_for_completed_documents')`)).rows;
  record("AC2", "015 global-read policies are gone", policies.length === 0, policies.map(r => r.policyname).join(", "));
}

// ── AC3: the mineral roll is permission-denied, not just empty ─────────────────────────────────────────────
for (const table of ["mineral_roll_imports", "mineral_roll_interests"]) {
  for (const [who, run] of [["authenticated (B)", fn => h.asUser(B, fn)], ["authenticated Brain operator (C)", fn => h.asUser(C, fn)], ["anon", fn => h.asAnon(fn)]]) {
    const sel = await run(db => outcome(db.query(`select * from public.${table} limit 1`)));
    record("AC3", `${table}: select as ${who} fails with 42501`, denied(sel), describe(sel));
  }
  const svc = await h.asService(db => outcome(db.query(`select count(*)::int as n from public.${table}`)));
  record("AC3", `${table}: service_role reads`, svc.ok && svc.rows[0].n === 1, describe(svc));
}
{
  const seq = (await h.admin(`select pg_get_serial_sequence('public.mineral_roll_interests','id') as s`)).rows[0].s;
  const priv = (await h.admin(`select has_sequence_privilege('authenticated', $1, 'usage') as a, has_sequence_privilege('anon', $1, 'usage') as b, has_sequence_privilege('service_role', $1, 'usage') as s`, [seq])).rows[0];
  record("AC3", "roll id sequence: no usage for anon/authenticated, usage for service_role", !priv.a && !priv.b && priv.s, JSON.stringify(priv));
  const fn = (await h.admin(`select to_regprocedure('public.mineral_roll_access()') as f`)).rows[0].f;
  record("AC3", "061 mineral_roll_access() is dropped", fn === null, String(fn));
  const pol = (await h.admin(`select policyname from pg_policies where tablename in ('mineral_roll_imports','mineral_roll_interests')`)).rows;
  record("AC3", "no read policy remains on either roll table", pol.length === 0, pol.map(r => r.policyname).join(", "));
}

// ── AC4: RPC authorization ───────────────────────────────────────────────────────────────────────────────
const CUSTOMER_CALLABLE_DEFINER = new Set(["enqueue_api_package(uuid,jsonb,jsonb)", "retry_api_package(uuid)", "save_reviewed_mineral_position(uuid,text,uuid,jsonb)",
  "enqueue_mineral_finder(uuid,jsonb)", "brain_access()", "enqueue_brain_investigation(uuid,text,jsonb,text)", "enqueue_discovery_campaign(uuid,text,jsonb)", "discovery_access()"]);
{
  const fns = (await h.admin(`select p.oid::regprocedure::text as fn, has_function_privilege('anon', p.oid, 'execute') as anon,
    has_function_privilege('authenticated', p.oid, 'execute') as auth from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef order by 1`)).rows;
  for (const f of fns) {
    const sig = f.fn.replace(/\s/g, "").replace(/^public\./, "");
    const shouldAuth = CUSTOMER_CALLABLE_DEFINER.has(sig);
    record("AC4", `security definer ${sig}: anon cannot execute`, !f.anon, `anon=${f.anon}`);
    record("AC4", `security definer ${sig}: authenticated ${shouldAuth ? "may" : "cannot"} execute`, f.auth === shouldAuth, `authenticated=${f.auth}`);
  }
}
const SERVICE_ONLY_CALLS = [
  ["finish_api_package", `select public.finish_api_package(gen_random_uuid(), gen_random_uuid(), '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, '[]'::jsonb)`],
  ["claim_mineral_finder", `select * from public.claim_mineral_finder()`],
  ["finish_mineral_finder", `select public.finish_mineral_finder(gen_random_uuid(), gen_random_uuid(), '{}'::jsonb)`],
  ["claim_brain_investigation", `select * from public.claim_brain_investigation()`],
  ["finish_brain_investigation", `select public.finish_brain_investigation(gen_random_uuid(), gen_random_uuid(), 'concluded', '{}'::jsonb, '', '[]'::jsonb, 0, 0, 'x')`],
  ["claim_discovery_campaign", `select * from public.claim_discovery_campaign()`],
  ["enqueue_campaign_investigation", `select * from public.enqueue_campaign_investigation(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'api', '{}'::jsonb, 'x', 1)`],
  ["finish_discovery_campaign", `select public.finish_discovery_campaign(gen_random_uuid(), gen_random_uuid(), 'complete', 'x', null)`],
];
for (const [name, sql] of SERVICE_ONLY_CALLS) {
  if (!(await h.admin(`select exists (select 1 from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace) as e`, [name])).rows[0].e) continue;
  const asB = await h.asUser(B, db => outcome(db.query(sql)));
  record("AC4", `${name}: authenticated cannot execute`, denied(asB), describe(asB));
  const asAnon = await h.asAnon(db => outcome(db.query(sql)));
  record("AC4", `${name}: anon cannot execute`, denied(asAnon), describe(asAnon));
}
{
  // retry_api_package with A's package id, as B: neutralised (false), A's package unchanged.
  const r = await h.asUser(B, db => outcome(db.query(`select public.retry_api_package($1) as v`, [p.pkgA.id])));
  const status = (await h.admin(`select status from trrc_packages where id = $1`, [p.pkgA.id])).rows[0].status;
  record("AC4", "retry_api_package(A's package) as B returns false and changes nothing", r.ok && r.rows[0].v === false && status === "failed", `${describe(r)} v=${r.rows[0]?.v}; status=${status}`);
  const s = await h.asUser(B, db => outcome(db.query(`select public.save_reviewed_mineral_position($1, '4200000001', $2, '{}'::jsonb)`, [p.jobA.id, p.analysisA.id])));
  record("AC4", "save_reviewed_mineral_position(A's job) as B is rejected", !s.ok && /Title scope unavailable/.test(s.message ?? ""), describe(s));
  const pub = await h.asUser(B, db => outcome(db.query(`select public.publish_title_analysis($1, $2, '{}'::jsonb, '[]'::jsonb, '{}'::jsonb)`, [p.jobA.id, p.analysisA.id])));
  record("AC4", "publish_title_analysis(A's job) as B is rejected", !pub.ok && /Title job unavailable/.test(pub.message ?? ""), describe(pub));
  const pkg = await h.asUser(B, db => outcome(db.query(`select public.enqueue_api_package($1, '[{"input":"4200000009","api10":"4200000009"}]'::jsonb, '{}'::jsonb) as id`, [randomUUID()])));
  const made = pkg.ok ? (await h.admin(`select k.user_id as pkg_user, (select json_agg(distinct r.user_id::text) from trrc_due_diligence_runs r where r.id::text in (select m->>'runId' from jsonb_array_elements(k.members_json) m)) as run_users
    from trrc_packages k where k.id = $1`, [pkg.rows[0].id])).rows[0] : null;
  record("AC4", "enqueue_api_package as B creates rows owned by B only", made?.pkg_user === B && JSON.stringify(made?.run_users) === JSON.stringify([B]), `${describe(pkg)} ${JSON.stringify(made)}`);
  if (has044) {
    const mf = await h.asUser(B, db => outcome(db.query(`select public.enqueue_mineral_finder($1, '{"criteria":{"county":"GAINES"}}'::jsonb) as id`, [randomUUID()])));
    const u = mf.ok ? (await h.admin(`select user_id from mineral_finder_jobs where id = $1`, [mf.rows[0].id])).rows[0].user_id : null;
    record("AC4", "enqueue_mineral_finder as B creates a job owned by B", u === B, `${describe(mf)} owner=${u}`);
  }
  if (has045) {
    const access = await h.asUser(B, db => outcome(db.query(`select public.brain_access() as v`)));
    const accessC = await h.asUser(C, db => outcome(db.query(`select public.brain_access() as v`)));
    record("AC4", "brain_access() answers for the caller only (B false, operator C true)", access.rows[0]?.v === false && accessC.rows[0]?.v === true, `${describe(access)} / ${describe(accessC)}`);
    const denyB = await h.asUser(B, db => outcome(db.query(`select public.enqueue_brain_investigation($1, 'api', '{"kind":"api"}'::jsonb, 'TEST')`, [randomUUID()])));
    record("AC4", "enqueue_brain_investigation as non-operator B is rejected", !denyB.ok && /not enabled/.test(denyB.message ?? ""), describe(denyB));
    const inv = await h.asUser(C, db => outcome(db.query(`select public.enqueue_brain_investigation($1, 'api', '{"kind":"api"}'::jsonb, 'TEST') as id`, [randomUUID()])));
    const u = inv.ok ? (await h.admin(`select user_id from brain_investigations where id = $1`, [inv.rows[0].id])).rows[0].user_id : null;
    record("AC4", "enqueue_brain_investigation as operator C creates rows owned by C", u === C, `${describe(inv)} owner=${u}`);
  }
  if (has049) {
    const spec = { area: {}, opportunityTypes: ["infill"], limits: { deepInvestigations: 0, candidates: 1, budgetUsd: 0 } };
    const camp = await h.asUser(C, db => outcome(db.query(`select public.enqueue_discovery_campaign($1, 'TEST', $2::jsonb) as id`, [randomUUID(), JSON.stringify(spec)])));
    const u = camp.ok ? (await h.admin(`select user_id from discovery_campaigns where id = $1`, [camp.rows[0].id])).rows[0].user_id : null;
    record("AC4", "enqueue_discovery_campaign as C creates rows owned by C", u === C, `${describe(camp)} owner=${u}`);
    const da = await h.asUser(B, db => outcome(db.query(`select public.discovery_access() as v`)));
    record("AC4", "discovery_access() answers for the caller only (B false)", da.ok && da.rows[0].v === false, describe(da));
  }
}

// ── AC5: profiles and subscriptions (after 068) ─────────────────────────────────────────────────────────
{
  const selfPaid = await h.asUser(A, db => outcome(db.query(`update public.profiles set subscription_status = 'active' where id = $1`, [A])));
  record("AC5", "A cannot set own profiles.subscription_status", zeroOrDenied(selfPaid), describe(selfPaid));
  const selfTrial = await h.asUser(A, db => outcome(db.query(`update public.profiles set trial_started_at = now() where id = $1`, [A])));
  record("AC5", "A cannot set own profiles.trial_started_at", zeroOrDenied(selfTrial), describe(selfTrial));
  const upsert = await h.asUser(A, db => outcome(db.query(`insert into public.profiles (id, subscription_status) values ($1, 'active') on conflict (id) do update set subscription_status = 'active'`, [A])));
  record("AC5", "A cannot upsert own profile as paid", denied(upsert), describe(upsert));
  const ownRead = await h.asUser(A, db => outcome(db.query(`select count(*)::int as n from public.profiles where id = $1`, [A])));
  record("AC5", "A reads own profile", ownRead.ok && ownRead.rows[0].n === 1, describe(ownRead));
  const subSelf = await h.asUser(A, db => outcome(db.query(`update public.subscriptions set status = 'active', plan = 'pro' where user_id = $1`, [A])));
  record("AC5", "A cannot set own subscriptions.status", zeroOrDenied(subSelf), describe(subSelf));
  const subIns = await h.asUser(A, db => outcome(db.query(`insert into public.subscriptions (user_id, status) values ($1, 'active') on conflict (user_id) do update set status = 'active'`, [A])));
  record("AC5", "A cannot upsert own subscription as active", denied(subIns), describe(subIns));
  const subRead = await h.asUser(A, db => outcome(db.query(`select count(*)::int as n from public.subscriptions where user_id = $1`, [A])));
  record("AC5", "A reads own subscription", subRead.ok && subRead.rows[0].n === 1, describe(subRead));
  const svc = await h.asService(db => outcome(db.query(`update public.profiles set subscription_status = 'active', trial_started_at = now() where id = $1`, [A])));
  const svc2 = await h.asService(db => outcome(db.query(`update public.subscriptions set status = 'active' where user_id = $1`, [A])));
  record("AC5", "service_role still writes profiles and subscriptions", svc.ok && svc.affected === 1 && svc2.ok && svc2.affected === 1, `${describe(svc)} / ${describe(svc2)}`);
  if (!applied068) {
    // Before 068 the matrix above skipped these tables; show B's view of A's rows here.
    const bp = await h.asUser(B, db => outcome(db.query(`select count(*)::int as n from public.profiles where id = $1`, [A])));
    record("AC5", "profiles: B selects A's profile", zeroOrDenied(bp), describe(bp));
    const bs = await h.asUser(B, db => outcome(db.query(`select count(*)::int as n from public.subscriptions where user_id = $1`, [A])));
    record("AC5", "subscriptions: B selects A's subscription", zeroOrDenied(bs), describe(bs));
  }
}

// ── 067 section 6 (P0-B): profiles is created with exactly the columns the app uses ─────────────────────────
if (shape === "production" && h.applied.some(f => f.startsWith("067_"))) {
  const cols = (await h.admin(`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'profiles' order by ordinal_position`)).rows.map(r => r.column_name);
  record("AC5", "067 creates profiles with the app's columns only", cols.join(",") === "id,trial_started_at,subscription_status,updated_at", cols.join(","));
  const fk = (await h.admin(`select confrelid::regclass::text as t, confdeltype as d from pg_constraint where conrelid = 'public.profiles'::regclass and contype = 'f'`)).rows;
  record("AC5", "profiles.id references auth.users on delete cascade", fk.length === 1 && fk[0].t === "auth.users" && fk[0].d === "c", JSON.stringify(fk));
  const anonPriv = (await h.admin(`select has_table_privilege('anon', 'public.profiles', 'select') or has_table_privilege('anon', 'public.profiles', 'insert') as v`)).rows[0].v;
  record("AC5", "anon has no privilege on profiles", anonPriv === false, String(anonPriv));
}

// ── AC6 (database): no relation a customer or anon can read holds a sentinel ─────────────────────────────
{
  for (const [who, role, run] of [["B", "authenticated", fn => h.asUser(B, fn)], ["Brain operator C", "authenticated", fn => h.asUser(C, fn)], ["anon", "anon", fn => h.asAnon(fn)]]) {
    const rels = (await h.admin(`select n.nspname as s, c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r','v','m','p','f') and n.nspname in ('public','storage') and has_table_privilege($1, c.oid, 'select') order by 1, 2`, [role])).rows;
    const hits = [];
    for (const r of rels) {
      const o = await run(db => outcome(db.query(`select count(*)::int as n from "${r.s}"."${r.t}" x where x::text like '%7F3A%'`)));
      if (o.ok && o.rows[0].n > 0) hits.push(`${r.s}.${r.t}=${o.rows[0].n}`);
    }
    record("AC6", `${who}: no readable relation contains a sentinel owner string (${rels.length} relations scanned)`, hits.length === 0, hits.join(", "));
  }
  const fns = (await h.admin(`select p.oid::regprocedure::text as fn from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosrc ilike '%mineral_roll%'
    and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))`)).rows;
  record("AC6", "no customer-executable function reads the mineral roll", fns.length === 0, fns.map(f => f.fn).join(", "));
  const views = (await h.admin(`select viewname from pg_views where schemaname = 'public' and definition ilike '%mineral_roll%'`)).rows;
  record("AC6", "no public view reads the mineral roll", views.length === 0, views.map(v => v.viewname).join(", "));
}

// ── R2: 067 and 068 are idempotent ───────────────────────────────────────────────────────────────────────
if (h.applied.some(f => f.startsWith("067_"))) {
  for (const m of listMigrations().filter(m => m.number === 67 || m.number === 68)) {
    const o = await outcome(h.db.exec(`set role postgres;\n${readFileSync(new URL(m.file, MIGRATIONS_DIR), "utf8")}\n;reset role;`));
    await h.db.exec("reset role");
    record("R2", `${m.file} re-applies cleanly`, o.ok, describe(o));
  }
  const again = await h.asUser(B, db => outcome(db.query(`select 1 from public.mineral_roll_interests limit 1`)));
  record("R2", "after re-applying, the roll is still permission-denied", denied(again), describe(again));
}
await h.close();

// ── R2: 067/068 apply to a database without 044-062, and 067 re-runs after they are applied ───────────────
if (through === Infinity) {
  const lite = await openRlsDatabase({ pglitePath, shape, include: m => m.number < 44 || m.number >= 67 });
  record("R2", "067 and 068 apply to a database without 044-062", lite.applied.includes("067_tenant_isolation.sql") && lite.applied.includes("068_profiles_write_lockdown.sql"), lite.applied.slice(-3).join(", "));
  const later = listMigrations().filter(m => m.number >= 44 && m.number <= 62);
  let ok = true, detail = "";
  for (const m of [...later, ...listMigrations().filter(m => m.number === 67)]) {
    const o = await outcome(lite.db.exec(`set role postgres;\n${readFileSync(new URL(m.file, MIGRATIONS_DIR), "utf8")}\n;reset role;`));
    await lite.db.exec("reset role");
    if (!o.ok) { ok = false; detail = `${m.file}: ${o.message}`; break; }
  }
  record("R2", "044-062 applied later, then 067 re-run: clean", ok, detail);
  const lateRoll = await lite.asUser(B, db => outcome(db.query(`select 1 from public.mineral_roll_interests limit 1`)));
  record("R2", "after the re-run the roll is permission-denied", denied(lateRoll), describe(lateRoll));
  const lateFn = (await lite.admin(`select to_regprocedure('public.mineral_roll_access()') as f`)).rows[0].f;
  record("R2", "after the re-run 061's function is gone", lateFn === null, String(lateFn));
  // 067 re-run after 068 must not re-open what 068 closed (067 creates profiles only when it is absent).
  await lite.admin(`insert into auth.users (id) values ('${A}') on conflict do nothing`);
  await lite.asService(db => db.query(`insert into public.profiles (id, trial_started_at, subscription_status) values ($1, null, 'none') on conflict (id) do nothing`, [A]));
  const reIns = await lite.asUser(A, db => outcome(db.query(`insert into public.profiles (id, subscription_status) values ($1, 'active') on conflict (id) do update set subscription_status = 'active'`, [A])));
  const reUpd = await lite.asUser(A, db => outcome(db.query(`update public.profiles set trial_started_at = now() where id = $1`, [A])));
  const after = (await lite.admin(`select trial_started_at, subscription_status from public.profiles where id = $1`, [A])).rows[0];
  record("R2", "after 067 is re-run, users still cannot write their own profile", denied(reIns) && zeroOrDenied(reUpd) && after.trial_started_at === null && after.subscription_status === "none",
    `${describe(reIns)} / ${describe(reUpd)}`);
  // Production had drifted: the documents bucket was public (found 2026-12-08). 067 must make it private again,
  // because a public bucket serves objects by URL with no policy check.
  await lite.admin(`insert into storage.buckets (id, name, public) values ('documents', 'documents', true) on conflict (id) do update set public = true`);
  const rerun = await outcome(lite.db.exec(`set role postgres;\n${readFileSync(new URL("067_tenant_isolation.sql", MIGRATIONS_DIR), "utf8")}\n;reset role;`));
  await lite.db.exec("reset role");
  const pub = (await lite.admin(`select public from storage.buckets where id = 'documents'`)).rows[0]?.public;
  record("AC1", "067 turns a drifted public documents bucket private", rerun.ok && pub === false, rerun.ok ? `public=${pub}` : rerun.message);
  await lite.close();
}

// ── Report ───────────────────────────────────────────────────────────────────────────────────────────────
const byAc = new Map();
for (const r of results) { if (!byAc.has(r.ac)) byAc.set(r.ac, { pass: 0, fail: 0 }); byAc.get(r.ac)[r.pass ? "pass" : "fail"]++; }
const failures = results.filter(r => !r.pass);
if (failures.length) {
  console.log(`\nFAILED (${failures.length}):`);
  for (const f of failures) console.log(`  [${f.ac}] ${f.name} -- ${f.detail}`);
}
console.log("\nSummary by criterion:");
for (const [ac, c] of [...byAc.entries()].sort()) console.log(`  ${ac}: ${c.pass} passed, ${c.fail} failed`);
console.log(`Total: ${results.length - failures.length}/${results.length} assertions passed.`);
if (expectFailures) {
  console.log(failures.length ? "As expected, the pre-fix schema fails the matrix." : "UNEXPECTED: the pre-fix schema passed every assertion.");
  process.exit(failures.length ? 0 : 1);
}
process.exit(failures.length ? 1 : 0);
