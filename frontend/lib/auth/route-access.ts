/**
 * Which paths the middleware lets through without a session (Phase 0 P0-B R1). Everything else needs a signed-in
 * user: pages redirect to /login, /api/* answers 401.
 *
 * Public pages: the marketing pages and the (auth) pages. There is no separate Supabase auth-callback route:
 * password-reset links land on /reset-password, which exchanges the code itself.
 *
 * Public API routes, each with its own check:
 *  - /api/version          no data (the deployed commit only)
 *  - /api/auth/*           sign-out (clears cookies, redirects to /login)
 *  - /api/billing/webhook  Stripe signature, STRIPE_WEBHOOK_SECRET (unset: 400, nothing written)
 *  - /api/cron/*           Bearer CRON_SECRET (unset: 401)
 *  - /api/trrc/ewa-proxy   Bearer TRRC_EWA_PROXY_SECRET (unset: 503), called server to server without a session
 *
 * /onboarding, /trial-expired and /account-check need a session but not a trial: they are protected here and sit
 * outside the (app) layout's trial gate.
 */

export type RouteAccess = "public" | "page" | "api";

export const PUBLIC_PAGES: readonly string[] = [
  "/", "/about", "/pricing", "/privacy", "/terms",
  "/login", "/signup", "/forgot-password", "/reset-password",
];

export const PUBLIC_API_PATHS: readonly string[] = ["/api/version", "/api/billing/webhook", "/api/trrc/ewa-proxy"];

/** Prefixes: the path itself and everything under it. */
export const PUBLIC_API_PREFIXES: readonly string[] = ["/api/auth", "/api/cron"];

/** Next.js internals (build assets, image optimizer, dev HMR). No app route can live under /_next. */
const FRAMEWORK_PREFIX = "/_next/";

function normalize(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.replace(/\/+$/, "") || "/";
  return pathname;
}

const underPrefix = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** How the middleware treats a request path. */
export function routeAccess(rawPathname: string): RouteAccess {
  if (rawPathname.startsWith(FRAMEWORK_PREFIX)) return "public";
  const path = normalize(rawPathname);
  if (PUBLIC_PAGES.includes(path)) return "public";
  if (PUBLIC_API_PATHS.includes(path)) return "public";
  if (PUBLIC_API_PREFIXES.some(p => underPrefix(path, p))) return "public";
  return underPrefix(path, "/api") ? "api" : "page";
}
