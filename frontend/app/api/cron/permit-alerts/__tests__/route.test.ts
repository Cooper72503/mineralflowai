/**
 * Phase 0 P0-B AC6 and AC8: the permit-alert cron refuses calls without CRON_SECRET and texts only users whose
 * `subscriptions.status` grants access. TRRC search and SMS are mocked; phone numbers are fictional.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePostgrest, type Row } from "@/lib/supabase/__tests__/fake-postgrest";

const mocks = vi.hoisted(() => ({ search: vi.fn(), sms: vi.fn() }));
vi.mock("@/lib/trrc/permit-tracker/fetch-permits", () => ({ searchNewDrillPermits: mocks.search }));
vi.mock("@/lib/notifications/sms", () => ({ sendPermitAlertSms: mocks.sms }));

import { GET } from "../route";

const CRON = "synthetic-cron-value";
/** user → [subscriptions.status (undefined: no row), profiles.subscription_status, texted?] */
const USERS: Record<string, [string | null | undefined, string, boolean]> = {
  "u-active": ["active", "none", true],
  "u-trialing": ["trialing", "none", true],
  "u-past-due": ["past_due", "active", false],
  "u-unpaid": ["unpaid", "active", false],
  "u-canceled": ["canceled", "active", false],
  "u-incomplete": ["incomplete", "active", false],
  "u-no-status": [null, "active", false],
  "u-no-row": [undefined, "active", false],
};

let db: ReturnType<typeof fakePostgrest>;
function setup(users: string[], opts?: Parameters<typeof fakePostgrest>[1]) {
  const rows = (f: (u: string, i: number) => Row | null) => users.map(f).filter((r): r is Row => r !== null);
  db = fakePostgrest({
    permit_alert_subscriptions: rows((u, i) => ({ user_id: u, phone_number: `555-01${String(i).padStart(2, "0")}`, sms_enabled: true, counties: ["Testville"] })),
    subscriptions: rows(u => USERS[u][0] === undefined ? null : { user_id: u, status: USERS[u][0] }),
    profiles: rows(u => ({ id: u, subscription_status: USERS[u][1] })),
    permit_alert_sent: [],
  }, opts);
  vi.stubGlobal("fetch", db.fetch);
}
const call = (auth?: string) => GET(new NextRequest("https://app.example/api/cron/permit-alerts", { headers: auth ? { authorization: auth } : {} }));
const texted = () => mocks.sms.mock.calls.map(c => c[0][0].userId).sort();

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", CRON);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.example");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-service-role");
  mocks.search.mockReset().mockResolvedValue({ rows: [{ statusNumber: "P-1", county: "TESTVILLE", operatorName: "TEST OPERATOR", leaseName: "TEST LEASE", wellNumber: "1" }] });
  mocks.sms.mockReset().mockResolvedValue([{ ok: true }]);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("CRON_SECRET", () => {
  it.each([["missing", undefined], ["wrong", "Bearer nope"], ["without Bearer", CRON]])("%s: 401, nothing read or sent", async (_label, auth) => {
    setup(Object.keys(USERS));
    expect((await call(auth)).status).toBe(401);
    expect(db.requests).toEqual([]);
  });

  it("unset: 401 for every request, even `Bearer undefined` and an empty bearer", async () => {
    vi.stubEnv("CRON_SECRET", "");
    setup(Object.keys(USERS));
    for (const auth of [undefined, "Bearer ", "Bearer undefined", `Bearer ${CRON}`]) expect((await call(auth)).status).toBe(401);
    expect(db.requests).toEqual([]);
  });
});

describe("who is texted", () => {
  it("active and trialing subscribers only, and profiles is not consulted", async () => {
    setup(Object.keys(USERS));
    const res = await call(`Bearer ${CRON}`);
    expect(res.status).toBe(200);
    expect(texted()).toEqual(Object.keys(USERS).filter(u => USERS[u][2]).sort());
    expect((await res.json()).data).toMatchObject({ subscribersChecked: 2, sent: 2, errors: [] });
    expect(db.requests.map(r => r.table)).not.toContain("profiles");
  });

  it.each(Object.keys(USERS).filter(u => !USERS[u][2]))("%s alone: no TRRC search and no SMS", async (user) => {
    setup([user]);
    expect((await call(`Bearer ${CRON}`)).status).toBe(200);
    expect(mocks.search).not.toHaveBeenCalled();
    expect(mocks.sms).not.toHaveBeenCalled();
  });

  it("a permit already sent is not sent again", async () => {
    setup(["u-active"]);
    await call(`Bearer ${CRON}`);
    await call(`Bearer ${CRON}`);
    expect(mocks.sms).toHaveBeenCalledTimes(1);
  });

  it("a failed subscriptions read is a 500 and sends nothing", async () => {
    setup(Object.keys(USERS), { failOn: r => r.table === "subscriptions" ? "synthetic failure" : null });
    expect((await call(`Bearer ${CRON}`)).status).toBe(500);
    expect(mocks.sms).not.toHaveBeenCalled();
  });
});
