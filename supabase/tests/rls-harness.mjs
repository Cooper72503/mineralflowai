/**
 * RLS test harness: a disposable PostgreSQL database shaped like a Supabase project, with every migration in
 * supabase/migrations applied in order, and helpers that run SQL as a signed-in user, as anon or as the service role.
 *
 * Backends (pick one; both give real PostgreSQL role and policy checks):
 *  - RLS_PG_URL=postgres://<superuser>:<password>@127.0.0.1:<port>/postgres  A local, isolated PostgreSQL server
 *    (e.g. a public.ecr.aws/supabase/postgres container started only for this test). The harness creates a fresh
 *    database per run (mfai_rls_<random>) and drops it afterwards (set RLS_KEEP_DB=1 to keep it).
 *  - pglite: pass the path to @electric-sql/pglite's dist/index.js as the first argument or in PGLITE_PATH
 *    (the convention of the other tests in this folder), or have the package resolvable.
 *
 * What the harness reproduces from Supabase BEFORE any migration runs, so a missing revoke is caught:
 *  - roles anon, authenticated (no login) and service_role (BYPASSRLS); migrations run as role postgres;
 *  - Supabase's default privileges: `alter default privileges for role postgres in schema public grant all on
 *    tables, sequences, functions to anon, authenticated, service_role`;
 *  - auth.users (id, email), auth.uid() / auth.role() / auth.jwt() reading the request.jwt.claim(s) settings the way
 *    PostgREST sets them;
 *  - storage.buckets, storage.objects (RLS on, ALL granted to anon/authenticated/service_role as storage-api does)
 *    and storage.foldername();
 *  - public.subscriptions, which no repo migration creates, in one of two shapes (opts.shape):
 *    "production" (default): what production has (read-only pre-checks, 2026-12-17): subscriptions with its columns,
 *      RLS on and one own-row read policy, and NO public.profiles (067 creates it);
 *    "drift": P0-A's stubs, profiles and subscriptions with the worst plausible policy drift (STUB_PROFILES_SQL),
 *      so 068 is also tested against a project whose dashboard-made profiles table is wide open.
 *
 * What it does NOT prove: that the live project matches the migration files. The live project can drift (profiles
 * and subscriptions exist only in the dashboard). Run supabase/ops/verify-tenant-isolation.sql against the live
 * project for that. Never point RLS_PG_URL at a hosted Supabase project.
 */
import { readFileSync, readdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { connectPg } from "./pg-wire.mjs";

export const MIGRATIONS_DIR = new URL("../migrations/", import.meta.url);

/** Every forward migration file, ordered by its numeric prefix. */
export function listMigrations() {
  return readdirSync(MIGRATIONS_DIR)
    .filter(f => /^\d{3}_.+\.sql$/.test(f))
    .map(f => ({ number: Number(f.slice(0, 3)), file: f }))
    .sort((a, b) => a.number - b.number || a.file.localeCompare(b.file));
}

const quote = v => v === null || v === undefined ? "null" : `'${String(v).replace(/'/g, "''")}'`;
export const sqlLiteral = quote;

const BOOTSTRAP_ROLES_SQL = `
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
  if not exists (select 1 from pg_roles where rolname = 'postgres') then create role postgres login createrole createdb bypassrls; end if;
end $$;`;

// Run as a superuser in the fresh database. Mirrors what a Supabase project has before any app migration.
const BOOTSTRAP_SQL = `
grant usage on schema public to anon, authenticated, service_role;
grant create on schema public to postgres;
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;

create schema if not exists auth;
grant usage on schema auth to anon, authenticated, service_role, postgres;
create table if not exists auth.users (id uuid primary key, email text);
grant select, references on auth.users to postgres;
grant all on auth.users to service_role;
create or replace function auth.uid() returns uuid language sql stable as $f$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                  (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $f$;
create or replace function auth.role() returns text language sql stable as $f$
  select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
                  (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'))::text $f$;
create or replace function auth.jwt() returns jsonb language sql stable as $f$
  select coalesce(nullif(current_setting('request.jwt.claim', true), ''), nullif(current_setting('request.jwt.claims', true), ''))::jsonb $f$;
grant execute on function auth.uid(), auth.role(), auth.jwt() to anon, authenticated, service_role, postgres;

create schema if not exists storage;
grant usage on schema storage to anon, authenticated, service_role, postgres;
create table if not exists storage.buckets (
  id text primary key, name text not null, owner uuid, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now());
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid,
  owner_id text, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now(),
  unique (bucket_id, name));
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;
alter table storage.buckets owner to postgres;
alter table storage.objects owner to postgres;
grant all on storage.buckets, storage.objects to anon, authenticated, service_role;
create or replace function storage.foldername(name text) returns text[] language plpgsql immutable as $f$
declare _parts text[];
begin
  select string_to_array(name, '/') into _parts;
  return _parts[1:array_length(_parts, 1) - 1];
end $f$;
grant execute on function storage.foldername(text) to anon, authenticated, service_role, postgres;
`;

/**
 * Stubs for the two tables no repo migration defines. Columns are the ones the app reads or writes
 * (frontend/lib/trial/trial-status.ts, app/api/activate-trial, app/api/billing/*, app/api/cron/permit-alerts).
 * The policies model drift the live project may have, so 068 is tested against the worst plausible case:
 *  - profiles carries the Supabase "user management starter" policies (everyone reads every profile; users insert
 *    and update their own row, which lets them set their own subscription_status);
 *  - subscriptions has RLS off, so the default grants apply as-is.
 * Created as role postgres, so Supabase's default privileges apply exactly as they do to dashboard-created tables.
 */
/**
 * Production's shape (Phase 0 P0-B, from the lead's read-only pre-checks on 2026-12-17): no public.profiles;
 * public.subscriptions with these columns, RLS on and one SELECT policy; Supabase's default grants (authenticated has
 * SELECT, and the rest, which RLS blocks). The policy text and the unique key on user_id are assumptions: the webhook
 * and checkout upsert on user_id, which needs one. Created as role postgres, like a dashboard table.
 */
export const PRODUCTION_SHAPE_SQL = `
create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete cascade,
  stripe_customer_id text, stripe_subscription_id text, status text, plan text,
  current_period_end timestamptz, cancel_at_period_end boolean default false,
  created_at timestamptz default now(), updated_at timestamptz default now());
alter table public.subscriptions enable row level security;
create policy "Users can view own subscription" on public.subscriptions for select using (auth.uid() = user_id);
`;

export const STUB_PROFILES_SQL = `
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  trial_started_at timestamptz, subscription_status text, updated_at timestamptz default now(),
  stub_extra_column text);
alter table public.profiles enable row level security;
create policy "Public profiles are viewable by everyone." on public.profiles for select using (true);
create policy "Users can insert their own profile." on public.profiles for insert with check (auth.uid() = id);
create policy "Users can update own profile." on public.profiles for update using (auth.uid() = id);
create table if not exists public.subscriptions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  stripe_customer_id text, stripe_subscription_id text, status text, plan text,
  current_period_end timestamptz, cancel_at_period_end boolean default false, updated_at timestamptz default now());
`;

async function resolvePglite(explicit) {
  const path = explicit ?? process.env.PGLITE_PATH;
  if (path) return (await import(pathToFileURL(path).href)).PGlite;
  try { return (await import("@electric-sql/pglite")).PGlite; } catch { return null; }
}

/** Normalised { exec, query, close } over pglite. */
function wrapPglite(pg) {
  return {
    async exec(sql) { const results = await pg.exec(sql); const last = results[results.length - 1] ?? { rows: [], affectedRows: 0 }; return { rows: last.rows ?? [], affectedRows: last.affectedRows ?? 0 }; },
    async query(sql, params) { const r = await pg.query(sql, params); return { rows: r.rows ?? [], affectedRows: r.affectedRows ?? 0 }; },
    close: () => pg.close(),
  };
}

/**
 * Open a fresh database and apply migrations.
 * @param {{ through?: number, include?: (m: {number:number,file:string}) => boolean, pglitePath?: string, stubs?: boolean, shape?: "production" | "drift", log?: (s: string) => void }} [opts]
 *   through: apply migrations numbered <= through (e.g. 62 = the state before Phase 0's 067/068).
 *   shape: "production" (default) or "drift"; see the header. stubs: false creates neither.
 */
export async function openRlsDatabase(opts = {}) {
  const log = opts.log ?? (() => {});
  const url = process.env.RLS_PG_URL;
  let db, backend, cleanup = async () => {};
  if (url) {
    if (/supabase\.co|supabase\.com|pooler/i.test(url)) throw new Error("RLS_PG_URL must point at a local, disposable PostgreSQL server, never a hosted Supabase project.");
    const admin = await connectPg(url);
    const name = `mfai_rls_${randomBytes(5).toString("hex")}`;
    await admin.exec(BOOTSTRAP_ROLES_SQL);
    await admin.exec(`create database ${name} owner postgres`);
    const u = new URL(url); u.pathname = `/${name}`;
    const conn = await connectPg(u.toString());
    db = { exec: sql => conn.exec(sql), query: (sql, params) => conn.query(sql, params), close: () => conn.close() };
    backend = `postgres (${(await conn.exec("show server_version")).rows[0].server_version}, database ${name})`;
    cleanup = async () => {
      if (process.env.RLS_KEEP_DB === "1") { log(`kept database ${name}`); await admin.close(); return; }
      await admin.exec(`drop database if exists ${name} with (force)`);
      await admin.close();
    };
  } else {
    const PGlite = await resolvePglite(opts.pglitePath);
    if (!PGlite) throw new Error("Set RLS_PG_URL to a local PostgreSQL server, or pass the path to @electric-sql/pglite/dist/index.js.");
    const pg = new PGlite();
    db = wrapPglite(pg);
    backend = `pglite (${(await db.query("show server_version")).rows[0].server_version})`;
    await db.exec(BOOTSTRAP_ROLES_SQL);
  }

  await db.exec(BOOTSTRAP_SQL);
  if (opts.stubs !== false) {
    const shape = opts.shape ?? "production";
    if (shape !== "production" && shape !== "drift") throw new Error(`Unknown harness shape: ${shape}`);
    await db.exec(`set role postgres; ${shape === "drift" ? STUB_PROFILES_SQL : PRODUCTION_SHAPE_SQL}; reset role;`);
  }

  const through = opts.through ?? Infinity;
  const applied = [];
  for (const m of listMigrations()) {
    if (m.number > through || (opts.include && !opts.include(m))) continue;
    const sql = readFileSync(new URL(m.file, MIGRATIONS_DIR), "utf8");
    try {
      await db.exec(`set role postgres;\n${sql}\n;reset role;`);
    } catch (e) {
      await db.exec("reset role").catch(() => {});
      throw new Error(`Migration ${m.file} failed: ${e.message}`);
    }
    applied.push(m.file);
    log(`applied ${m.file}`);
  }
  await db.exec("reset role");
  return new RlsHarness(db, backend, applied, cleanup);
}

export class RlsHarness {
  constructor(db, backend, applied, cleanup) { this.db = db; this.backend = backend; this.applied = applied; this.cleanup = cleanup; }

  /** Superuser SQL (seeding, catalog checks). RLS does not apply. */
  async admin(sql, params) { await this.db.exec("reset role; select set_config('request.jwt.claims', '', false), set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claim.role', '', false)"); return this.db.query(sql, params); }

  async as(role, claims, fn) {
    const json = JSON.stringify(claims);
    await this.db.exec(`reset role;
      select set_config('request.jwt.claims', ${quote(json)}, false),
             set_config('request.jwt.claim.sub', ${quote(claims.sub ?? "")}, false),
             set_config('request.jwt.claim.role', ${quote(claims.role)}, false);
      set role ${role};`);
    try {
      return await fn({ query: (sql, params) => this.db.query(sql, params), exec: sql => this.db.exec(sql) });
    } finally {
      await this.db.exec("reset role; select set_config('request.jwt.claims', '', false), set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claim.role', '', false)");
    }
  }

  /** Run fn as a signed-in user: role authenticated, JWT sub = uid (what PostgREST does for a user token). */
  asUser(uid, fn) { return this.as("authenticated", { sub: uid, role: "authenticated", aud: "authenticated" }, fn); }
  /** Run fn as the anon key. */
  asAnon(fn) { return this.as("anon", { role: "anon" }, fn); }
  /** Run fn as the service-role key (BYPASSRLS). */
  asService(fn) { return this.as("service_role", { role: "service_role" }, fn); }

  async close() { try { await this.db.close(); } finally { await this.cleanup(); } }
}

/** Outcome of a statement for the matrix: rows, affected count, or the SQLSTATE it failed with. */
export async function outcome(promise) {
  try { const r = await promise; return { ok: true, rows: r.rows, affected: r.affectedRows, code: null, message: null }; }
  catch (e) { return { ok: false, rows: [], affected: 0, code: e.code ?? null, message: e.message }; }
}
