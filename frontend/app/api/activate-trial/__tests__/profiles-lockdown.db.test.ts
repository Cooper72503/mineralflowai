/**
 * Phase 0 P0-B against a real database: the real activation route, Stripe webhook and trial gate run on a disposable
 * PostgreSQL database built by supabase/tests/rls-harness.mjs in production's shape (no profiles table until 067;
 * production's subscriptions), once as it stands when P0-B ships (through 067) and once after 068 locks user writes
 * to `profiles` and `subscriptions`. A second suite walks one database through production's own sequence. The same code must work on both, so P0-B can
 * go live first and 068 can follow. The last test shows why the order matters: the pre-P0-B write fails under 068.
 * Runs when RLS_PG_URL (a local, disposable PostgreSQL server) or PGLITE_PATH is set; skipped otherwise.
 */
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openRlsDatabase } from "../../../../../supabase/tests/rls-harness.mjs";
import { pgliteClient } from "../../../../../supabase/tests/pglite-client.mjs";
import { connectPg } from "../../../../../supabase/tests/pg-wire.mjs";
import { fetchTrialStatus } from "@/lib/trial/trial-status";
import { trialGateRedirect } from "@/lib/trial/trial-gate";
import { isInternalStaff } from "@/lib/auth/internal-staff";
import { readFileSync } from "node:fs";

type Session = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
type Harness = { db: { exec: (sql: string) => Promise<unknown> }; admin: Session["query"]; asAnon: <T>(fn: (db: Session) => Promise<T>) => Promise<T>; asUser: <T>(uid: string, fn: (db: Session) => Promise<T>) => Promise<T>;
  asService: <T>(fn: (db: Session) => Promise<T>) => Promise<T>; close: () => Promise<void> };

const mocks = vi.hoisted(() => ({ uid: "", service: null as unknown, queue: [] as unknown[], event: null as unknown, retrieve: vi.fn() }));
vi.mock("@/lib/supabase/from-route-request", () => ({ createSupabaseFromRouteRequest: async () => ({ auth: { getUser: async () => ({ data: { user: { id: mocks.uid } }, error: null }) } }) }));
vi.mock("@/lib/supabase/admin", () => ({ createServiceRoleClient: () => mocks.queue.shift() ?? mocks.service }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => mocks.service }));
vi.mock("@/lib/stripe", () => ({ STRIPE_CONFIGURED: true, getStripe: () => ({ webhooks: { constructEvent: () => mocks.event }, subscriptions: { retrieve: mocks.retrieve } }) }));

import { POST as activateRoute } from "../route";
import { POST as webhookRoute } from "@/app/api/billing/webhook/route";

const enabled = !!(process.env.RLS_PG_URL || process.env.PGLITE_PATH);
const uid = (n: number) => `0f5e1a2b-3c4d-4e5f-8a9b-${String(n).padStart(12, "0")}`;
const OLD = "2026-01-02T03:04:05.000Z";
const iso = (v: unknown) => v === null ? null : new Date(v as string).toISOString();

describe.skipIf(!enabled).each([["before 068 (P0-B just shipped)", 67], ["after 068", 68]])("P0-B code, database %s", (_label, through) => {
  let h: Harness;
  let next = 1;
  beforeAll(async () => { h = await openRlsDatabase({ through }) as unknown as Harness; }, 120000);
  afterAll(async () => { await h?.close(); });
  beforeEach(() => { vi.stubEnv("STRIPE_WEBHOOK_SECRET", "synthetic-signing-value-for-tests"); vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  async function user(profile?: { trial_started_at: string | null; subscription_status: string | null }) {
    const id = uid(next++);
    await h.admin(`insert into auth.users (id, email) values ($1, $2)`, [id, `${id}@example.invalid`]);
    if (profile) await h.admin(`insert into public.profiles (id, trial_started_at, subscription_status) values ($1, $2, $3)`, [id, profile.trial_started_at, profile.subscription_status]);
    return id;
  }
  const profileOf = async (id: string) => { const r = (await h.admin(`select trial_started_at, subscription_status from public.profiles where id = $1`, [id])).rows[0]; return r && { trial_started_at: iso(r.trial_started_at), subscription_status: r.subscription_status }; };
  const activate = (id: string, calls = 1) => h.asService(async db => {
    mocks.uid = id; mocks.service = pgliteClient(db as never);
    return Promise.all(Array.from({ length: calls }, async () => { const r = await activateRoute(new Request("https://app.example/api/activate-trial", { method: "POST" })); const body = await r.json(); return { status: r.status, already: body.already_active, at: iso(body.trial_started_at ?? null) }; }));
  });
  const stripeEvent = (id: string, type: string, status: string, over: object = {}) => h.asService(async db => {
    mocks.service = pgliteClient(db as never);
    const sub = { id: "sub_TEST_A", customer: `cus_TEST_${id.slice(-4)}`, status, current_period_end: 1_800_000_000, cancel_at_period_end: false, metadata: { supabase_user_id: id }, ...over };
    mocks.retrieve.mockResolvedValue(sub);
    mocks.event = { type, data: { object: type.startsWith("checkout") ? { mode: "subscription", subscription: sub.id, customer: sub.customer, metadata: {} } : sub } };
    return (await webhookRoute(new NextRequest("https://app.example/api/billing/webhook", { method: "POST", body: "{}" }))).status;
  });
  /** The gate as the layout runs it: read through the user's own connection. */
  const gate = (id: string) => h.asUser(id, async db => { const s = await fetchTrialStatus(pgliteClient(db as never) as never, id); return [s.state, trialGateRedirect(s, "/dashboard", true)]; });

  it("a new sign-up starts a trial; a second call changes nothing", async () => {
    const id = await user();
    expect(await gate(id)).toEqual(["no_trial", "/onboarding"]);
    const [first] = await activate(id);
    expect(first).toMatchObject({ status: 200, already: false });
    expect(await profileOf(id)).toEqual({ trial_started_at: first.at, subscription_status: "trialing" });
    expect(await activate(id)).toEqual([{ status: 200, already: true, at: first.at }]);
    expect(await gate(id)).toEqual(["active", null]);
  });

  it("parallel calls leave one timestamp", async () => {
    const id = await user();
    const results = await activate(id, 5);
    expect(results.filter(r => !r.already)).toHaveLength(1);
    expect(new Set(results.map(r => r.at))).toEqual(new Set([(await profileOf(id))!.trial_started_at]));
  });

  // pglite has one connection, so this part needs a PostgreSQL server: the second call really waits on the first.
  it.runIf(!!process.env.RLS_PG_URL).each([["no profile row yet", false], ["an existing fresh profile", true]])("two connections at once, %s: the waiting call returns the first call's timestamp", async (_case, exists) => {
    const id = await user(exists ? { trial_started_at: null, subscription_status: "none" } : undefined);
    const url = new URL(process.env.RLS_PG_URL!);
    url.pathname = `/${(await h.admin(`select current_database() as d`)).rows[0].d}`;
    const conns = await Promise.all([connectPg(url.toString()), connectPg(url.toString())]);
    try {
      for (const c of conns) await c.exec("set role service_role");
      const call = (c: unknown) => { mocks.uid = id; mocks.queue.push(pgliteClient(c as never)); return activateRoute(new Request("https://app.example/api/activate-trial", { method: "POST" })).then(r => r.json()); };
      await conns[0].exec("begin");
      const first = await call(conns[0]);
      let secondDone = false;
      const pending = call(conns[1]).then(b => { secondDone = true; return b; });
      await new Promise(r => setTimeout(r, 300));
      expect(secondDone).toBe(false); // blocked on the uncommitted row
      await conns[0].exec("commit");
      const second = await pending;
      expect([first.already_active, second.already_active]).toEqual([false, true]);
      expect(iso(second.trial_started_at)).toBe(iso(first.trial_started_at));
      expect((await profileOf(id))!.trial_started_at).toBe(iso(first.trial_started_at));
    } finally {
      mocks.queue.length = 0;
      for (const c of conns) await c.close();
    }
  });

  it.each(["active", "past_due", "cancelled", "expired", "trialing"])("an existing %s profile keeps its status and timestamp", async (subscription_status) => {
    const id = await user({ trial_started_at: OLD, subscription_status });
    expect(await activate(id)).toEqual([{ status: 200, already: true, at: OLD }]);
    expect(await profileOf(id)).toEqual({ trial_started_at: OLD, subscription_status });
  });

  it("checkout, failed payment and cancellation move the gate, and activation cannot undo them", async () => {
    const id = await user({ trial_started_at: OLD, subscription_status: "trialing" });
    expect(await gate(id)).toEqual(["expired", "/trial-expired"]);
    // Checkout's customer-id upsert, before payment: not paid.
    await h.asService(db => pgliteClient(db as never).from("subscriptions").upsert({ user_id: id, stripe_customer_id: `cus_TEST_${id.slice(-4)}` }, { onConflict: "user_id" }) as unknown as Promise<unknown>);
    expect(await gate(id)).toEqual(["expired", "/trial-expired"]);
    for (const [type, status, want] of [
      ["checkout.session.completed", "trialing", ["paid", null]], ["checkout.session.completed", "trialing", ["paid", null]],
      ["customer.subscription.updated", "active", ["paid", null]], ["customer.subscription.updated", "past_due", ["past_due", "/billing"]],
      ["customer.subscription.deleted", "canceled", ["lapsed", "/billing"]],
    ] as const) {
      expect(await stripeEvent(id, type, status)).toBe(200);
      await activate(id);
      expect(await gate(id), `${type} ${status}`).toEqual(want);
    }
    expect((await h.admin(`select count(*)::int as n from public.subscriptions where user_id = $1`, [id])).rows[0].n).toBe(1);
  });

  it("a profile that says active is not paid", async () => {
    expect(await gate(await user({ trial_started_at: OLD, subscription_status: "active" }))).toEqual(["expired", "/trial-expired"]);
  });

  it.runIf(through === 68)("under 068 a signed-in user cannot write either table, so the pre-P0-B activation would fail", async () => {
    const id = await user({ trial_started_at: OLD, subscription_status: "trialing" });
    await stripeEvent(id, "customer.subscription.updated", "past_due");
    const upsert = (table: string, row: object, key: string) => h.asUser(id, db => pgliteClient(db as never).from(table).upsert(row, { onConflict: key }) as unknown as Promise<{ error: { message: string } | null }>);
    expect((await upsert("profiles", { id, trial_started_at: new Date().toISOString(), subscription_status: "trialing" }, "id")).error?.message).toMatch(/permission denied/);
    expect((await upsert("subscriptions", { user_id: id, status: "active", plan: "pro" }, "user_id")).error?.message).toMatch(/permission denied/);
    expect(await gate(id)).toEqual(["past_due", "/billing"]);
  });
});

/**
 * Production's sequence on one database (Cooper's decisions of 2026-12-17): the schema through 062 in production's
 * shape with several accounts, some with a subscriptions row whose status is 'free'; then 067 (creates and backfills
 * profiles); the pre-P0-B code until P0-B ships; P0-B's code; then 068. Clock injected into the gate.
 */
describe.skipIf(!enabled)("production's sequence: 062 → 067 → P0-B code → 068", () => {
  let h: Harness;
  const DAY = 24 * 60 * 60 * 1000;
  const id = (n: number) => `1a2b3c4d-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const ACCOUNTS = [1, 2, 3, 4, 5, 6].map(id);
  const STAFF = id(6);
  const STAFF_ENV = { MFAI_INTERNAL_USER_IDS: STAFF };
  let migratedAt = 0;
  const migration = (file: string) => h.db.exec(`set role postgres;\n${readFileSync(new URL(`../../../../../supabase/migrations/${file}`, import.meta.url), "utf8")}\n;reset role;`);
  const newAccount = async (n: number) => { await h.admin(`insert into auth.users (id, email) values ($1, $2)`, [id(n), `account-${n}@example.invalid`]); return id(n); };
  /** The (app) layout's decision for this account at this time, read through the account's own connection. */
  const gate = (uid: string, at: number, env: Record<string, string | undefined> = {}, path = "/dashboard") => h.asUser(uid, async db => {
    const staff = isInternalStaff(uid, env);
    const s = staff ? { state: "paid" as const } : await fetchTrialStatus(pgliteClient(db as never) as never, uid, new Date(at));
    return [s.state, trialGateRedirect(s, path, true, staff)];
  });
  const activate = (uid: string) => h.asService(async db => {
    mocks.uid = uid; mocks.service = pgliteClient(db as never);
    const r = await activateRoute(new Request("https://app.example/api/activate-trial", { method: "POST" }));
    return { status: r.status, body: await r.json() };
  });
  /** What the pre-P0-B /api/activate-trial did: upsert the caller's own row with the caller's own client. */
  const oldActivation = (caller: string, rowId: string) => h.asUser(caller, db => pgliteClient(db as never).from("profiles")
    .upsert({ id: rowId, trial_started_at: new Date().toISOString(), subscription_status: "trialing", updated_at: new Date().toISOString() }, { onConflict: "id", ignoreDuplicates: false }) as unknown as Promise<{ error: { message: string } | null }>);
  const row = async (uid: string) => (await h.admin(`select trial_started_at, subscription_status from public.profiles where id = $1`, [uid])).rows[0];

  beforeAll(async () => {
    h = await openRlsDatabase({ through: 62 }) as unknown as Harness;
    for (const [i, uid] of ACCOUNTS.entries()) await h.admin(`insert into auth.users (id, email) values ($1, $2)`, [uid, `account-${i + 1}@example.invalid`]);
    await h.admin(`insert into public.subscriptions (user_id, stripe_customer_id, status, plan) values ($1, 'cus_TEST_1', 'free', 'free'), ($2, 'cus_TEST_2', 'free', 'free')`, [ACCOUNTS[0], ACCOUNTS[1]]);
  }, 120000);
  afterAll(async () => { await h?.close(); });
  beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  it("before 067 there is no profiles table: P0-B's gate fails closed for customers, never for staff", async () => {
    expect((await h.admin(`select to_regclass('public.profiles') as t`)).rows[0].t).toBeNull();
    expect(await gate(ACCOUNTS[0], Date.now())).toEqual(["error", "/account-check"]);
    expect(await gate(STAFF, Date.now(), STAFF_ENV)).toEqual(["paid", null]);
    expect(await gate(STAFF, Date.now(), {})).toEqual(["error", "/account-check"]);
  });

  it("067 creates profiles and gives every existing account a trial starting now", async () => {
    const before = Date.now();
    await migration("067_tenant_isolation.sql");
    migratedAt = Date.now();
    const rows = (await h.admin(`select p.id, p.trial_started_at, p.subscription_status from auth.users u left join public.profiles p on p.id = u.id order by u.id`)).rows;
    expect(rows).toHaveLength(ACCOUNTS.length);
    for (const r of rows) {
      expect(r.id).not.toBeNull();
      expect(r.subscription_status).toBe("trialing");
      const t = new Date(r.trial_started_at as string).getTime();
      expect(t).toBeGreaterThanOrEqual(before - 1000);
      expect(t).toBeLessThanOrEqual(migratedAt + 1000);
    }
    // Re-running 067 does not add, move or restart anything.
    await migration("067_tenant_isolation.sql");
    expect((await h.admin(`select count(*)::int as n from public.profiles`)).rows[0].n).toBe(ACCOUNTS.length);
  });

  it("between 067 and P0-B, the pre-P0-B code works on the caller's own row and nobody else's", async () => {
    // A sign-up in this window: no row yet; the old onboarding upserts it with the user's client.
    const late = await newAccount(7);
    expect(await row(late)).toBeUndefined();
    expect((await oldActivation(late, late)).error).toBeNull();
    expect(await row(late)).toMatchObject({ subscription_status: "trialing" });
    expect((await oldActivation(ACCOUNTS[0], ACCOUNTS[0])).error).toBeNull(); // the old code restarts its own trial (fixed by P0-B)
    // The old layout's read: own row only.
    const own = await h.asUser(ACCOUNTS[0], db => db.query(`select id from public.profiles`));
    expect(own.rows.map(r => r.id)).toEqual([ACCOUNTS[0]]);
    // Nobody else's row.
    const victim = await row(ACCOUNTS[1]);
    expect((await oldActivation(late, ACCOUNTS[1])).error?.message).toMatch(/row-level security|permission denied/);
    const upd = await h.asUser(late, db => db.query(`update public.profiles set subscription_status = 'active' where id = $1 returning id`, [ACCOUNTS[1]]));
    expect(upd.rows).toEqual([]);
    const del = await h.asUser(late, db => db.query(`delete from public.profiles where id = $1 returning id`, [ACCOUNTS[1]]).then(r => r.rows, e => e.code));
    expect(["42501", []]).toContainEqual(del);
    expect(await row(ACCOUNTS[1])).toEqual(victim);
    expect(await h.asAnon(db => db.query(`select count(*)::int as n from public.profiles`).then(r => r.rows[0].n, e => e.code))).toBe("42501");
  });

  for (const stage of ["P0-B code, before 068", "after 068"]) {
    it(`${stage}: trial for backfilled accounts, then the trial-expired page; new accounts onboard; staff pass`, async () => {
      if (stage === "after 068") await migration("068_profiles_write_lockdown.sql");
      const now = Date.now();
      const later = migratedAt + 8 * DAY;
      // Backfilled accounts, with production's 'free' subscriptions rows and without any.
      for (const uid of [ACCOUNTS[1], ACCOUNTS[2]]) {
        expect(await gate(uid, now)).toEqual(["active", null]);
        expect(await gate(uid, later)).toEqual(["expired", "/trial-expired"]);
        expect(await gate(uid, later, {}, "/billing")).toEqual(["expired", null]);
      }
      // A new account: onboarding, then activation (service role), then access; a second activation changes nothing.
      const fresh = await newAccount(stage === "after 068" ? 9 : 8);
      expect(await gate(fresh, now)).toEqual(["no_trial", "/onboarding"]);
      const first = await activate(fresh);
      expect(first).toMatchObject({ status: 200, body: { ok: true, already_active: false } });
      expect(await activate(fresh)).toMatchObject({ status: 200, body: { ok: true, already_active: true, trial_started_at: first.body.trial_started_at } });
      expect(await gate(fresh, Date.now())).toEqual(["active", null]);
      // Backfilled accounts keep their trial start through activation.
      const kept = await row(ACCOUNTS[2]);
      expect(await activate(ACCOUNTS[2])).toMatchObject({ status: 200, body: { already_active: true } });
      expect(await row(ACCOUNTS[2])).toEqual(kept);
      // Staff are never redirected; with MFAI_INTERNAL_USER_IDS unset or empty they are treated like anyone else.
      expect(await gate(STAFF, later, STAFF_ENV)).toEqual(["paid", null]);
      expect(await gate(STAFF, later, {})).toEqual(["expired", "/trial-expired"]);
      expect(await gate(STAFF, later, { MFAI_INTERNAL_USER_IDS: "" })).toEqual(["expired", "/trial-expired"]);
      if (stage === "after 068") {
        expect((await oldActivation(fresh, fresh)).error?.message).toMatch(/permission denied/);
        expect((await h.admin(`select count(*)::int as n from pg_policies where schemaname = 'public' and tablename = 'profiles'`)).rows[0].n).toBe(1);
      }
    });
  }
});
