/**
 * Phase 0 P0-B AC8: the Stripe webhook is the only writer of paid status. Events are synthetic and signed locally
 * with a test secret, so Stripe's real signature check runs; nothing calls Stripe (subscriptions.retrieve is mocked,
 * and the stubbed fetch throws on any address but the in-memory PostgREST).
 */
import Stripe from "stripe";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePostgrest, type Row } from "@/lib/supabase/__tests__/fake-postgrest";
import { computeTrialStatus, type SubscriptionRow } from "@/lib/trial/trial-status";
import { trialGateRedirect } from "@/lib/trial/trial-gate";

const stripe = vi.hoisted(() => ({ retrieve: vi.fn() }));
vi.mock("@/lib/stripe", async () => {
  const { default: StripeLib } = await import("stripe");
  return { STRIPE_CONFIGURED: true, getStripe: () => ({ webhooks: StripeLib.webhooks, subscriptions: { retrieve: stripe.retrieve } }) };
});

import { POST } from "../route";

const SIGNING = "synthetic-signing-value-for-tests";
const USER = "0f5e1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b";
const CUSTOMER = "cus_TEST_A";
const PERIOD_END = 1_800_000_000; // 2027-01-15T08:00:00Z
const OLD_TRIAL = { trial_started_at: "2026-01-01T00:00:00.000Z", subscription_status: "trialing" };

let db: ReturnType<typeof fakePostgrest>;
const row = () => db.tables.subscriptions.find(r => r.user_id === USER);
const withoutUpdatedAt = (r: Row | undefined) => { const { updated_at: _ignored, ...rest } = r ?? {}; return rest; };
const gate = () => { const s = computeTrialStatus(OLD_TRIAL, row() as unknown as SubscriptionRow); return { state: s.state, redirect: trialGateRedirect(s, "/dashboard", true) }; };

function subscription(status: string, over: Record<string, unknown> = {}) {
  return { id: "sub_TEST_A", object: "subscription", customer: CUSTOMER, status, current_period_end: PERIOD_END, cancel_at_period_end: false, metadata: { supabase_user_id: USER }, ...over };
}
/** A completed session as /api/billing/checkout creates it: the user id is on the subscription, not the session. */
const session = (over: Record<string, unknown> = {}) => ({ id: "cs_TEST_A", object: "checkout.session", mode: "subscription", customer: CUSTOMER, subscription: "sub_TEST_A", metadata: {}, ...over });
const event = (type: string, object: object) => JSON.stringify({ id: "evt_TEST", object: "event", api_version: "2023-10-16", created: 1_790_000_000, type, data: { object } });

async function send(payload: string, signature?: string | null) {
  const header = signature === undefined ? Stripe.webhooks.generateTestHeaderString({ payload, secret: SIGNING }) : signature;
  return POST(new NextRequest("https://app.example/api/billing/webhook", { method: "POST", body: payload, headers: header === null ? {} : { "stripe-signature": header } }));
}

beforeEach(() => {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SIGNING);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.example");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-service-role");
  // What checkout leaves before payment: a row with the customer id and no status.
  db = fakePostgrest({ subscriptions: [{ user_id: USER, stripe_customer_id: CUSTOMER, status: null }] });
  vi.stubGlobal("fetch", db.fetch);
  stripe.retrieve.mockReset().mockImplementation(async () => subscription("trialing"));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("valid events", () => {
  it("a completed checkout makes the user paid (the pre-checkout row alone does not)", async () => {
    expect(gate()).toEqual({ state: "expired", redirect: "/trial-expired" });
    expect((await send(event("checkout.session.completed", session()))).status).toBe(200);
    expect(withoutUpdatedAt(row())).toEqual({
      user_id: USER, stripe_customer_id: CUSTOMER, stripe_subscription_id: "sub_TEST_A", status: "trialing", plan: "pro",
      current_period_end: new Date(PERIOD_END * 1000).toISOString(), cancel_at_period_end: false,
    });
    expect(gate()).toEqual({ state: "paid", redirect: null });
  });

  it("a checkout session that carries the user id itself still works", async () => {
    stripe.retrieve.mockImplementation(async () => subscription("trialing", { metadata: {} }));
    await send(event("checkout.session.completed", session({ metadata: { supabase_user_id: USER } })));
    expect(row()?.status).toBe("trialing");
  });

  it("with no user id anywhere, checkout and updates fall back to the stored customer id", async () => {
    stripe.retrieve.mockImplementation(async () => subscription("trialing", { metadata: {} }));
    await send(event("checkout.session.completed", session()));
    expect(row()?.status).toBe("trialing");
    await send(event("customer.subscription.updated", subscription("active", { metadata: {} })));
    expect(row()?.status).toBe("active");
  });

  it("an unknown customer, or a checkout that is not a subscription, writes nothing", async () => {
    stripe.retrieve.mockImplementation(async () => subscription("trialing", { metadata: {}, customer: "cus_TEST_UNKNOWN" }));
    expect((await send(event("checkout.session.completed", session({ customer: "cus_TEST_UNKNOWN" })))).status).toBe(200);
    expect((await send(event("customer.subscription.updated", subscription("active", { metadata: {}, customer: "cus_TEST_UNKNOWN" })))).status).toBe(200);
    expect((await send(event("checkout.session.completed", session({ mode: "payment" })))).status).toBe(200);
    expect(db.writes()).toEqual([]);
  });

  it.each([
    ["checkout.session.completed", session(), "trialing"],
    ["customer.subscription.updated", subscription("active", { cancel_at_period_end: true }), "active"],
    ["customer.subscription.updated", subscription("past_due"), "past_due"],
    ["customer.subscription.deleted", subscription("canceled"), "canceled"],
  ])("replaying %s (%#) leaves the same row", async (type, object, status) => {
    const payload = event(type, object);
    await send(payload);
    const once = withoutUpdatedAt(row());
    expect(once.status).toBe(status);
    for (let i = 0; i < 3; i++) expect((await send(payload)).status).toBe(200);
    expect(withoutUpdatedAt(row())).toEqual(once);
    expect(db.tables.subscriptions).toHaveLength(1);
  });

  it("checkout, then past_due: the row ends past_due and the user goes to /billing", async () => {
    await send(event("checkout.session.completed", session()));
    await send(event("customer.subscription.updated", subscription("past_due")));
    expect(row()).toMatchObject({ status: "past_due", plan: "free" });
    expect(gate()).toEqual({ state: "past_due", redirect: "/billing" });
  });

  it("cancel at period end keeps access until Stripe says canceled, then /billing", async () => {
    await send(event("customer.subscription.updated", subscription("active", { cancel_at_period_end: true })));
    expect(row()).toMatchObject({ status: "active", cancel_at_period_end: true });
    expect(gate()).toEqual({ state: "paid", redirect: null });
    await send(event("customer.subscription.deleted", subscription("canceled", { cancel_at_period_end: true })));
    expect(gate()).toEqual({ state: "lapsed", redirect: "/billing" });
  });

  it("never writes profiles", async () => {
    for (const [type, object] of [["checkout.session.completed", session()], ["customer.subscription.updated", subscription("active")], ["customer.subscription.deleted", subscription("canceled")]] as const) await send(event(type, object));
    expect(db.writes().length).toBe(3);
    expect(new Set(db.requests.map(r => r.table))).toEqual(new Set(["subscriptions"]));
    expect(db.requests.every(r => r.apikey === "synthetic-service-role")).toBe(true);
  });
});

describe("refused events", () => {
  const payload = event("customer.subscription.updated", subscription("active"));
  it.each<[string, string, () => string | null]>([
    ["no signature", payload, () => null],
    ["a junk signature", payload, () => "t=1,v1=synthetic"],
    ["a signature made with another secret", payload, () => Stripe.webhooks.generateTestHeaderString({ payload, secret: "another-synthetic-value" })],
    ["a body changed after signing", payload.replace("active", "trialing"), () => Stripe.webhooks.generateTestHeaderString({ payload, secret: SIGNING })],
  ])("%s: 400 and nothing read or written", async (_label, body, header) => {
    expect((await send(body, header())).status).toBe(400);
    expect(db.requests).toEqual([]);
    expect(stripe.retrieve).not.toHaveBeenCalled();
  });

  it("STRIPE_WEBHOOK_SECRET unset: 400 and nothing written", async () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    expect((await send(payload)).status).toBe(400);
    expect(db.requests).toEqual([]);
  });
});
