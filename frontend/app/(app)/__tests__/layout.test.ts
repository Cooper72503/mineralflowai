/**
 * Phase 0 P0-B AC2 and AC8: the real (app) layout and the pages outside it, with Supabase and next/navigation
 * mocked. redirect() throws, as it does in Next.
 */
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  pathname: "/dashboard" as string | null,
  user: null as { id: string; email: string } | null,
  authThrows: false,
  tables: {} as Record<string, { data: unknown; error: { message: string } | null }>,
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers(state.pathname ? { "x-pathname": state.pathname } : {}) }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => { if (state.authThrows) throw new Error("network"); return { data: { user: state.user }, error: state.user ? null : { message: "missing" } }; } },
    from: (table: string) => { const q = { select: () => q, eq: () => q, maybeSingle: async () => state.tables[table] }; return q; },
  }),
}));
vi.mock("@/app/components/Sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/app/components/TrialBanner", () => ({ TrialBanner: ({ daysLeft }: { daysLeft: number }) => `BANNER ${daysLeft}` }));
vi.mock("@/app/(onboarding)/onboarding/OnboardingClient", () => ({ OnboardingClient: () => "ONBOARDING" }));
// The app compiles JSX for Next.js (classic runtime under vitest): the components expect React in scope.
(globalThis as { React?: unknown }).React = React;

import AppLayout from "../layout";
import AccountCheckPage from "@/app/(onboarding)/account-check/page";
import OnboardingPage from "@/app/(onboarding)/onboarding/page";
import TrialExpiredPage from "@/app/(onboarding)/trial-expired/page";

const USER = { id: "0f5e1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b", email: "user@example.invalid" };
const DAY = 24 * 60 * 60 * 1000;
const ok = (data: unknown) => ({ data, error: null });
const failed = { data: null, error: { message: "synthetic failure" } };
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();

/** Where a server component sends the user, or the markup it renders. */
async function visit(render: () => Promise<unknown>): Promise<string> {
  try {
    return renderToStaticMarkup(await render() as React.ReactElement);
  } catch (e) {
    const m = /^REDIRECT (.+)$/.exec((e as Error).message);
    if (!m) throw e;
    return `-> ${m[1]}`;
  }
}
const layout = () => visit(() => AppLayout({ children: "PAGE" }));

beforeEach(() => {
  Object.assign(state, { pathname: "/dashboard", user: USER, authThrows: false, tables: { profiles: ok({ trial_started_at: daysAgo(30) }), subscriptions: ok(null) } });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("NODE_ENV", "production");
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("(app) layout", () => {
  it.each(["active", "trialing"])("a %s subscriber whose MFAI trial ended 23 days ago gets the page, without the trial banner", async (status) => {
    state.tables.subscriptions = ok({ status });
    const html = await layout();
    expect(html).toContain("PAGE");
    expect(html).not.toContain("BANNER");
  });

  it.each(["past_due", "unpaid", "canceled", "incomplete_expired", "paused"])("%s goes to /billing, and /billing itself renders", async (status) => {
    state.tables.subscriptions = ok({ status });
    expect(await layout()).toBe("-> /billing");
    state.pathname = "/billing";
    expect(await layout()).toContain("PAGE");
  });

  it("an expired MFAI trial goes to /trial-expired, and can still reach /billing and /settings", async () => {
    expect(await layout()).toBe("-> /trial-expired");
    for (const p of ["/billing", "/settings"]) { state.pathname = p; expect(await layout()).toContain("PAGE"); }
  });

  it("no profile row goes to /onboarding; a running trial gets the page with the banner", async () => {
    state.tables.profiles = ok(null);
    expect(await layout()).toBe("-> /onboarding");
    state.tables.profiles = ok({ trial_started_at: daysAgo(2) });
    const html = await layout();
    expect(html).toContain("PAGE");
    expect(html).toContain("BANNER 5");
  });

  it.each(["profiles", "subscriptions"])("a failed %s query goes to /account-check in production and passes elsewhere", async (table) => {
    state.tables = { profiles: ok({ trial_started_at: daysAgo(2) }), subscriptions: ok(null), [table]: failed };
    expect(await layout()).toBe("-> /account-check");
    vi.stubEnv("NODE_ENV", "development");
    expect(await layout()).toContain("PAGE");
  });

  it("still guards the session itself", async () => {
    state.user = null;
    expect(await layout()).toBe("-> /login");
    state.authThrows = true;
    expect(await layout()).toBe("-> /login");
  });
});

describe("(app) layout: internal staff", () => {
  const states: [string, Record<string, { data: unknown; error: { message: string } | null }>][] = [
    ["no profile row", { profiles: ok(null), subscriptions: ok(null) }],
    ["trial over", { profiles: ok({ trial_started_at: daysAgo(30) }), subscriptions: ok(null) }],
    ["past_due", { profiles: ok({ trial_started_at: daysAgo(30) }), subscriptions: ok({ status: "past_due" }) }],
    ["canceled", { profiles: ok(null), subscriptions: ok({ status: "canceled" }) }],
    ["unreadable account (no profiles table)", { profiles: failed, subscriptions: failed }],
  ];

  it.each(states)("a staff account is never redirected: %s", async (_label, tables) => {
    vi.stubEnv("MFAI_INTERNAL_USER_IDS", `11111111-2222-4333-8444-555555555555, ${USER.id}`);
    state.tables = tables;
    for (const p of ["/dashboard", "/mineral-finder", "/billing"]) {
      state.pathname = p;
      const html = await layout();
      expect(html, p).toContain("PAGE");
      expect(html).not.toContain("BANNER");
    }
  });

  it.each(["", "   ", "not-a-uuid", "11111111-2222-4333-8444-555555555555"])("MFAI_INTERNAL_USER_IDS=%j gives this account no bypass", async (value) => {
    vi.stubEnv("MFAI_INTERNAL_USER_IDS", value);
    state.tables = { profiles: failed, subscriptions: failed };
    expect(await layout()).toBe("-> /account-check");
    state.tables = { profiles: ok(null), subscriptions: ok(null) };
    expect(await layout()).toBe("-> /onboarding");
  });

  it("unset MFAI_INTERNAL_USER_IDS gives no bypass", async () => {
    const saved = process.env.MFAI_INTERNAL_USER_IDS;
    delete process.env.MFAI_INTERNAL_USER_IDS;
    try {
      state.tables = { profiles: ok({ trial_started_at: daysAgo(30) }), subscriptions: ok({ status: "free" }) };
      expect(await layout()).toBe("-> /trial-expired");
    } finally {
      if (saved !== undefined) process.env.MFAI_INTERNAL_USER_IDS = saved;
    }
  });
});

describe("pages outside the trial gate", () => {
  it("/account-check renders while the account cannot be read: it never redirects to itself", async () => {
    state.tables = { profiles: failed, subscriptions: failed };
    const html = await visit(() => AccountCheckPage());
    expect(html).toContain("verify your account right now");
    expect(html).toContain('href="/dashboard"');
  });

  it("/account-check needs a session", async () => {
    state.user = null;
    expect(await visit(() => AccountCheckPage())).toBe("-> /login");
    state.authThrows = true;
    expect(await visit(() => AccountCheckPage())).toBe("-> /login");
  });

  it("/onboarding and /trial-expired send paid users to the app and former paid users to /billing", async () => {
    for (const page of [OnboardingPage, TrialExpiredPage]) {
      for (const [status, to] of [["active", "/dashboard"], ["trialing", "/dashboard"], ["past_due", "/billing"], ["canceled", "/billing"]]) {
        state.tables.subscriptions = ok({ status });
        expect(await visit(() => page())).toBe(`-> ${to}`);
      }
    }
  });

  it("a user with no paid plan still sees onboarding and the trial-ended page", async () => {
    expect(await visit(() => TrialExpiredPage())).toContain("Your free trial has ended");
    state.tables.profiles = ok(null);
    expect(await visit(() => OnboardingPage())).toContain("ONBOARDING");
  });
});
