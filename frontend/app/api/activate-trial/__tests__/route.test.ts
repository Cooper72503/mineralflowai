/**
 * Phase 0 P0-B AC3 (and AC8's "activation cannot downgrade a paid user"). The session is mocked; the service-role
 * client is the real supabase-js client talking to an in-memory PostgREST, so the `where` guards are checked as sent.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePostgrest, type Row } from "@/lib/supabase/__tests__/fake-postgrest";
import { computeTrialStatus, type SubscriptionRow, type UserProfile } from "@/lib/trial/trial-status";

const session = vi.hoisted(() => ({ user: null as { id: string } | null, from: vi.fn() }));
vi.mock("@/lib/supabase/from-route-request", () => ({
  createSupabaseFromRouteRequest: async () => ({
    auth: { getUser: async () => ({ data: { user: session.user }, error: session.user ? null : { message: "Auth session missing!" } }) },
    from: session.from, // the user's own client must never be used to read or write tables here
  }),
}));

import { POST } from "../route";

const ID = "0f5e1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b";
const OTHER = "1f5e1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b";
const OLD = "2026-01-02T03:04:05.000Z";

let db: ReturnType<typeof fakePostgrest>;
function setup(tables: Record<string, Row[]>, opts?: Parameters<typeof fakePostgrest>[1]) {
  db = fakePostgrest(tables, opts);
  vi.stubGlobal("fetch", db.fetch);
}
const call = async () => { const res = await POST(new Request("https://app.example/api/activate-trial", { method: "POST" })); return { status: res.status, body: await res.json() }; };
const profile = () => db.tables.profiles.find(r => r.id === ID)!;

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.example");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-service-role");
  session.user = { id: ID };
  session.from.mockReset().mockImplementation(() => { throw new Error("user-scoped table access"); });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("first activation", () => {
  it.each<[string, Row[]]>([
    ["no profile row", []],
    ["a fresh row with status none", [{ id: ID, trial_started_at: null, subscription_status: "none" }]],
    ["a fresh row with no status", [{ id: ID, trial_started_at: null, subscription_status: null }]],
  ])("starts the trial: %s", async (_label, rows) => {
    setup({ profiles: [...rows, { id: OTHER, trial_started_at: null, subscription_status: "none" }] });
    const before = Date.now();
    const { status, body } = await call();
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true, trial_started_at: profile().trial_started_at, already_active: false });
    expect(Date.parse(body.trial_started_at)).toBeGreaterThanOrEqual(before);
    expect(profile().subscription_status).toBe("trialing");
    // Nobody else's row moves.
    expect(db.tables.profiles.find(r => r.id === OTHER)).toEqual({ id: OTHER, trial_started_at: null, subscription_status: "none" });
  });

  it("writes with the service role only, guarded in the UPDATE itself", async () => {
    setup({ profiles: [] });
    await call();
    expect(session.from).not.toHaveBeenCalled();
    expect(db.requests.every(r => r.apikey === "synthetic-service-role")).toBe(true);
    const [insert, update] = db.writes();
    expect(db.writes()).toHaveLength(2);
    expect(insert).toMatchObject({ method: "POST", table: "profiles", params: expect.arrayContaining([["on_conflict", "id"]]) });
    expect(insert.prefer).toContain("resolution=ignore-duplicates");
    expect(insert.body).not.toHaveProperty("trial_started_at");
    expect(update).toMatchObject({ method: "PATCH", table: "profiles" });
    expect(update.params).toEqual(expect.arrayContaining([
      ["id", `eq.${ID}`], ["trial_started_at", "is.null"], ["or", "(subscription_status.is.null,subscription_status.eq.none)"],
    ]));
  });
});

describe("repeat activation", () => {
  it("a second call returns the original timestamp and changes nothing", async () => {
    setup({ profiles: [] });
    const first = await call();
    const saved = { ...profile() };
    await new Promise(r => setTimeout(r, 5));
    const second = await call();
    expect(second.body).toEqual({ ok: true, trial_started_at: first.body.trial_started_at, already_active: true });
    expect(profile()).toEqual(saved);
  });

  it("parallel calls leave exactly one timestamp, and one of them started it", async () => {
    setup({ profiles: [] });
    const results = await Promise.all([call(), call(), call(), call()]);
    expect(db.tables.profiles).toHaveLength(1);
    expect(new Set(results.map(r => r.body.trial_started_at))).toEqual(new Set([profile().trial_started_at]));
    expect(results.filter(r => r.body.already_active === false)).toHaveLength(1);
  });

  it("an ended trial cannot be restarted", async () => {
    setup({ profiles: [{ id: ID, trial_started_at: OLD, subscription_status: "trialing" }] });
    expect((await call()).body).toEqual({ ok: true, trial_started_at: OLD, already_active: true });
    expect(profile()).toEqual({ id: ID, trial_started_at: OLD, subscription_status: "trialing" });
  });
});

describe("existing accounts are untouched", () => {
  it.each(["active", "past_due", "expired", "cancelled", "canceled", "unpaid", "something_else"])("status %s, with and without a timestamp", async (subscription_status) => {
    for (const trial_started_at of [OLD, null]) {
      const row = { id: ID, trial_started_at, subscription_status, updated_at: OLD };
      setup({ profiles: [{ ...row }] });
      expect((await call()).body).toEqual({ ok: true, trial_started_at, already_active: true });
      expect(profile()).toEqual(row);
    }
  });

  it.each(["active", "trialing"])("a user paid under subscriptions.status=%s stays paid whatever their profile says", async (status) => {
    for (const rows of [[], [{ id: ID, trial_started_at: null, subscription_status: "none" }], [{ id: ID, trial_started_at: OLD, subscription_status: "trialing" }]]) {
      const sub = { user_id: ID, status, plan: "pro" };
      setup({ profiles: rows, subscriptions: [{ ...sub }] });
      expect((await call()).status).toBe(200);
      expect(db.tables.subscriptions).toEqual([sub]);
      expect(db.writes().every(r => r.table === "profiles")).toBe(true);
      expect(computeTrialStatus(profile() as unknown as UserProfile, db.tables.subscriptions[0] as unknown as SubscriptionRow).state).toBe("paid");
    }
  });
});

describe("refusals", () => {
  it("no session: 401 and no write", async () => {
    session.user = null;
    setup({ profiles: [] });
    expect(await call()).toEqual({ status: 401, body: { ok: false, error: "Not authenticated." } });
    expect(db.requests).toEqual([]);
  });

  it("no service role configured: 500, and no fallback to the user's own client", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    setup({ profiles: [] });
    expect((await call()).status).toBe(500);
    expect(db.requests).toEqual([]);
    expect(session.from).not.toHaveBeenCalled();
  });

  it.each(["POST", "PATCH", "GET"])("a failed %s is a 500 that does not repeat the database message", async (method) => {
    setup({ profiles: [] }, { failOn: r => r.method === method ? "synthetic database detail" : null });
    const { status, body } = await call();
    expect(status).toBe(500);
    expect(body).toEqual({ ok: false, error: "Failed to activate trial. Please try again." });
  });
});
