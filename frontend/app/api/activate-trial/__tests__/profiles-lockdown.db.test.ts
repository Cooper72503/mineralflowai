/**
 * Phase 0 P0-B against a real database: the real activation route, Stripe webhook and trial gate run on a disposable
 * PostgreSQL database built by supabase/tests/rls-harness.mjs, once as it stands when P0-B ships (through 067) and
 * once after 068 locks user writes to `profiles` and `subscriptions`. The same code must work on both, so P0-B can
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

type Session = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
type Harness = { admin: Session["query"]; asUser: <T>(uid: string, fn: (db: Session) => Promise<T>) => Promise<T>;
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
