/**
 * Phase 0 P0-B AC1: the middleware session gate. NextRequest is real; Supabase is mocked. Every page and API route
 * is read from the app/ directory, so a new route is covered (and must be classified) without editing this file.
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const getUser = vi.fn();
vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn((_url: string, _key: string, opts: { cookies: { setAll: (c: unknown[]) => void } }) => {
    return {
      auth: {
        getUser: (token?: string) => getUser(token, opts),
      },
    };
  }),
}));

import { middleware, config } from "@/middleware";
import { PUBLIC_API_PATHS, PUBLIC_API_PREFIXES, PUBLIC_PAGES, routeAccess } from "../route-access";

const APP = path.resolve(__dirname, "../../../app");
const USER = { id: "0f5e1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b", email: "user@example.invalid" };

/** Every file named `name` under app/, as the URL path it serves (route groups dropped, params filled). */
function routesNamed(name: string): { file: string; url: string; group: string | null }[] {
  const out: { file: string; url: string; group: string | null }[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!e.name.startsWith("_") && e.name !== "__tests__") walk(p); }
      else if (e.name === name) {
        const rel = path.relative(APP, path.dirname(p)).split(path.sep).filter(Boolean);
        const group = rel.find(s => /^\(.+\)$/.test(s)) ?? null;
        const segs = rel.filter(s => !/^\(.+\)$/.test(s)).map(s => s.startsWith("[...") ? "a/b" : s.startsWith("[") ? "00000000-0000-4000-8000-000000000001" : s);
        out.push({ file: path.relative(APP, p), url: "/" + segs.join("/"), group });
      }
    }
  };
  walk(APP);
  return out.sort((a, b) => a.url.localeCompare(b.url));
}
const PAGES = [...routesNamed("page.tsx"), ...routesNamed("page.ts")];
const API_ROUTES = [...routesNamed("route.ts"), ...routesNamed("route.tsx")];

function signedOut() { getUser.mockResolvedValue({ data: { user: null }, error: { name: "AuthSessionMissingError", message: "Auth session missing!" } }); }
function signedIn() { getUser.mockResolvedValue({ data: { user: USER }, error: null }); }
const req = (url: string, init?: ConstructorParameters<typeof NextRequest>[1]) => new NextRequest(new URL(url, "https://app.example"), init);
const passed = (res: Response) => res.headers.get("x-middleware-next") === "1";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.example");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic-anon-key");
  getUser.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("route inventory", () => {
  it("finds the app's pages and API routes", () => {
    expect(PAGES.length).toBeGreaterThan(20);
    expect(API_ROUTES.length).toBeGreaterThanOrEqual(60);
    expect(PAGES.map(p => p.url)).toContain("/dashboard");
  });

  it("every public page on the allow-list is a real page outside (app), (onboarding)", () => {
    for (const p of PUBLIC_PAGES) {
      const page = PAGES.find(x => x.url === p);
      expect(page, p).toBeDefined();
      expect(["(app)", "(onboarding)"]).not.toContain(page!.group);
    }
  });

  it("every public API path is a real route, and every prefix has one", () => {
    for (const p of PUBLIC_API_PATHS) expect(API_ROUTES.map(r => r.url), p).toContain(p);
    for (const p of PUBLIC_API_PREFIXES) expect(API_ROUTES.some(r => r.url.startsWith(`${p}/`)), p).toBe(true);
  });

  it("classifies exactly these API routes as public", () => {
    expect(API_ROUTES.filter(r => routeAccess(r.url) === "public").map(r => r.url)).toEqual([
      "/api/auth/signout", "/api/billing/webhook", "/api/cron/permit-alerts", "/api/trrc/ewa-proxy", "/api/version",
    ]);
  });

  it("no page in (app) or (onboarding) is public", () => {
    const gated = PAGES.filter(p => p.group === "(app)" || p.group === "(onboarding)");
    expect(gated.length).toBeGreaterThan(15);
    for (const p of gated) expect(routeAccess(p.url), p.file).toBe("page");
  });
});

describe("signed out", () => {
  beforeEach(signedOut);

  it.each(PAGES.filter(p => p.group === "(app)").map(p => [p.url, p.file]))("(app) page %s redirects to /login", async (url) => {
    const res = await middleware(req(`${url}?tab=x`));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://app.example/login");
  });

  it.each(["/onboarding", "/trial-expired", "/account-check"])("%s (session, no trial) redirects to /login", async (url) => {
    const res = await middleware(req(url));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://app.example/login");
  });

  it.each([
    "/api/trrc/due-diligence", "/api/trrc/title-chain", "/api/billing/checkout", "/api/mineral-finder",
    "/api/brain/investigations", "/api/discovery/campaigns",
  ])("%s gets 401", async (url) => {
    const res = await middleware(req(url, { method: "POST" }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, error: "Not authenticated." });
  });

  it.each(API_ROUTES.filter(r => routeAccess(r.url) === "api").map(r => [r.url, r.file]))("protected API route %s gets 401", async (url) => {
    expect((await middleware(req(url))).status).toBe(401);
  });

  it.each(PUBLIC_PAGES)("public page %s passes", async (url) => {
    const res = await middleware(req(url));
    expect(passed(res)).toBe(true);
    expect(res.headers.get("x-pathname")).toBe(url);
  });

  it.each([
    ["/api/billing/webhook", { method: "POST", headers: { "stripe-signature": "t=1,v1=synthetic" } }],
    ["/api/cron/permit-alerts", { headers: { authorization: "Bearer synthetic-cron" } }],
    ["/api/cron/lease-alerts", {}],
    ["/api/trrc/ewa-proxy", { method: "POST", headers: { authorization: "Bearer synthetic-proxy" } }],
    ["/api/version", {}],
    ["/api/auth/signout", {}],
  ] as const)("%s is not blocked by the middleware (it has its own check)", async (url, init) => {
    const res = await middleware(req(url, init as never));
    expect(passed(res)).toBe(true);
    expect(getUser).not.toHaveBeenCalled();
  });

  it("does not let a look-alike of a public path through", async () => {
    for (const url of ["/api/authx", "/api/cronjob", "/api/billing/webhooks", "/api/trrc/ewa-proxy-x", "/api/versions", "/loginx", "/pricing/x"]) {
      const res = await middleware(req(url));
      expect(passed(res), url).toBe(false);
    }
  });

  it("an image-like last segment on an API route does not skip the gate", async () => {
    expect((await middleware(req("/api/trrc/due-diligence/x.png"))).status).toBe(401);
  });

  it("an anon key or a junk token as Bearer does not pass", async () => {
    getUser.mockImplementation(async (token?: string) => token
      ? { data: { user: null }, error: { message: "invalid JWT" } }
      : { data: { user: null }, error: { message: "Auth session missing!" } });
    const res = await middleware(req("/api/billing/checkout", { method: "POST", headers: { authorization: "Bearer synthetic-anon-key" } }));
    expect(res.status).toBe(401);
  });
});

describe("fail closed", () => {
  it.each(["/dashboard", "/api/mineral-finder"])("a thrown session check on %s is a redirect or 401, never a pass", async (url) => {
    getUser.mockRejectedValue(new Error("network down"));
    const res = await middleware(req(url));
    expect(passed(res)).toBe(false);
    expect([307, 401]).toContain(res.status);
  });

  it("an error result with a user object still counts as signed out", async () => {
    getUser.mockResolvedValue({ data: { user: USER }, error: { message: "bad" } });
    expect((await middleware(req("/dashboard"))).status).toBe(307);
  });

  it("missing Supabase configuration on a protected path is a redirect, not a pass", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    signedIn();
    expect((await middleware(req("/dashboard"))).status).toBe(307);
    expect((await middleware(req("/api/mineral-finder"))).status).toBe(401);
  });

  it("a session check that never answers times out into a redirect", async () => {
    vi.useFakeTimers();
    try {
      getUser.mockReturnValue(new Promise(() => {}));
      const pending = middleware(req("/dashboard"));
      await vi.advanceTimersByTimeAsync(5000);
      expect((await pending).status).toBe(307);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("signed in", () => {
  beforeEach(signedIn);

  it.each(["/dashboard", "/billing", "/settings", "/onboarding", "/account-check", "/mineral-finder/00000000-0000-4000-8000-000000000001"])("page %s passes with x-pathname", async (url) => {
    const res = await middleware(req(url));
    expect(passed(res)).toBe(true);
    expect(res.headers.get("x-pathname")).toBe(url);
    // The layout reads x-pathname from the forwarded request headers.
    expect(res.headers.get("x-middleware-request-x-pathname")).toBe(url);
  });

  it("API routes pass unchanged", async () => {
    const res = await middleware(req("/api/mineral-finder", { method: "POST", headers: { "content-type": "application/json", "x-custom": "1" } }));
    expect(passed(res)).toBe(true);
    expect(res.headers.get("x-middleware-request-x-custom")).toBe("1");
    expect(res.headers.get("x-middleware-request-content-type")).toBe("application/json");
  });

  it("a client-sent x-pathname is overwritten with the real path", async () => {
    const res = await middleware(req("/dashboard", { headers: { "x-pathname": "/billing" } }));
    expect(res.headers.get("x-middleware-request-x-pathname")).toBe("/dashboard");
  });

  it("an API request with a valid Bearer token and no session cookie passes", async () => {
    getUser.mockImplementation(async (token?: string) => token === "synthetic-user-access-token"
      ? { data: { user: USER }, error: null }
      : { data: { user: null }, error: { message: "Auth session missing!" } });
    const res = await middleware(req("/api/billing/checkout", { method: "POST", headers: { authorization: "Bearer synthetic-user-access-token" } }));
    expect(passed(res)).toBe(true);
  });

  it("a Bearer token alone does not open a page (pages use the cookie session)", async () => {
    getUser.mockImplementation(async (token?: string) => token ? { data: { user: USER }, error: null } : { data: { user: null }, error: { message: "missing" } });
    expect((await middleware(req("/dashboard", { headers: { authorization: "Bearer synthetic-user-access-token" } }))).status).toBe(307);
  });

  it("refreshed session cookies are written to the forwarded request and the response", async () => {
    getUser.mockImplementation(async (_t: unknown, opts: { cookies: { setAll: (c: { name: string; value: string; options: object }[]) => void } }) => {
      opts.cookies.setAll([{ name: "sb-project-auth-token", value: "refreshed", options: { path: "/" } }]);
      return { data: { user: USER }, error: null };
    });
    const res = await middleware(req("/dashboard", { headers: { cookie: "sb-project-auth-token=old" } }));
    expect(passed(res)).toBe(true);
    expect(res.headers.get("set-cookie")).toContain("sb-project-auth-token=refreshed");
    expect(res.headers.get("x-middleware-request-cookie")).toContain("sb-project-auth-token=refreshed");
    expect(res.headers.get("x-middleware-request-x-pathname")).toBe("/dashboard");
  });
});

describe("matcher (compiled the way next build compiles it)", () => {
  const require = createRequire(import.meta.url);
  const { getMiddlewareMatchers } = require("next/dist/build/analysis/get-page-static-info") as {
    getMiddlewareMatchers: (m: unknown, c: object) => { regexp: string }[];
  };
  const regexes = getMiddlewareMatchers(config.matcher, {}).map(m => new RegExp(m.regexp));
  const runs = (p: string) => regexes.some(r => r.test(p));

  it("runs on every page and API route", () => {
    for (const r of [...PAGES, ...API_ROUTES]) expect(runs(r.url), r.url).toBe(true);
  });

  it("runs on dynamic routes whose last segment looks like an image", () => {
    for (const p of ["/api/trrc/due-diligence/x.png", "/mineral-finder/x.svg", "/api/brain/investigations/a/documents/b.jpg"]) expect(runs(p), p).toBe(true);
  });

  it("skips build assets, the favicon and top-level images", () => {
    for (const p of ["/_next/static/chunks/main.js", "/_next/image", "/favicon.ico", "/logo.png"]) expect(runs(p), p).toBe(false);
  });
});
