/**
 * EWA Proxy Route
 *
 * Proxies requests to webapps2.rrc.texas.gov for server-side callers whose TLS stack cannot reach it (Deno's rustls
 * refuses webapps2's RSA key exchange without forward secrecy; Node.js/OpenSSL supports it).
 *
 * Covers the webapps2.rrc.texas.gov origin only:
 *   /EWA/   — wellbore, production, lease queries
 *   /PDA/   — ICE compliance & violations portal (JSF/PrimeFaces)
 *
 * POST /api/trrc/ewa-proxy
 * Body: {
 *   url:            string                     — full target URL; must be https://webapps2.rrc.texas.gov/...
 *   method?:        "GET" | "POST"             — default "GET"
 *   body?:          string                     — request body (POST only)
 *   cookies?:       string                     — Cookie header value (for session maintenance)
 *   extra_headers?: Record<string, string>     — only Faces-Request and Content-Type (see ALLOWED_EXTRA_HEADERS)
 * }
 * Response: { html: string, status: number, set_cookie: string[] }
 * Auth: Authorization: Bearer <TRRC_EWA_PROXY_SECRET>. Unset secret: 503. Missing or wrong: 401.
 *
 * Phase 0 P0-B: the host is checked on the parsed URL (exact hostname, https, no port, no credentials), every
 * redirect hop is re-checked against the same rule and never followed off the host, and the secret is compared in
 * constant time. The only caller in the repo was the trrc-dd-execute edge function, removed in P0-B; this route is
 * kept (no caller remains in frontend/, worker/ or scripts/).
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EWA_HOST = "webapps2.rrc.texas.gov";
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 25_000;
const ALLOWED_METHODS = new Set(["GET", "POST"]);
/**
 * The extra headers callers may set, exactly the ones the removed edge function sent (its ICE compliance query:
 * `Faces-Request: partial/ajax` and `Content-Type`). Anything else, Host, Authorization and Cookie included, is
 * refused with 400. Cookies go in the `cookies` field.
 */
const ALLOWED_EXTRA_HEADERS = new Map([
  ["faces-request", "Faces-Request"],
  ["content-type", "Content-Type"],
]);

const json = (status: number, body: object) => NextResponse.json(body, { status });

/** The parsed target when it is https://webapps2.rrc.texas.gov with no port and no credentials; otherwise null. */
function parseEwaUrl(raw: unknown, base?: URL): URL | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  let u: URL;
  try {
    u = base ? new URL(raw, base) : new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  if (u.hostname !== EWA_HOST) return null;
  if (u.port !== "") return null;
  if (u.username !== "" || u.password !== "") return null;
  return u;
}

/** Constant-time check of the Authorization header against `Bearer <secret>` (both hashed to equal length). */
function bearerMatches(header: string | null, secret: string): boolean {
  const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();
  return timingSafeEqual(digest(header ?? ""), digest(`Bearer ${secret}`));
}

function setCookiesOf(res: Response): string[] {
  const h = res.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof h.getSetCookie === "function") return h.getSetCookie();
  const one = res.headers.get("set-cookie");
  return one ? [one] : [];
}

export async function POST(req: NextRequest) {
  // Fail closed: if the secret isn't configured, this route must not become an open proxy.
  const secret = process.env.TRRC_EWA_PROXY_SECRET;
  if (!secret) return json(503, { error: "Proxy not configured" });
  if (!bearerMatches(req.headers.get("authorization"), secret)) return json(401, { error: "Unauthorized" });

  let input: unknown;
  try {
    input = await req.json();
  } catch {
    return json(400, { error: "Invalid JSON body" });
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) return json(400, { error: "Invalid JSON body" });
  const { url, method: rawMethod, body: reqBody, cookies, extra_headers } = input as Record<string, unknown>;

  const target = parseEwaUrl(url);
  if (!target) return json(400, { error: `Only https://${EWA_HOST} URLs are allowed` });

  const method = rawMethod === undefined ? "GET" : typeof rawMethod === "string" ? rawMethod.toUpperCase() : "";
  if (!ALLOWED_METHODS.has(method)) return json(400, { error: "Only GET and POST are allowed" });
  if (reqBody !== undefined && typeof reqBody !== "string") return json(400, { error: "body must be a string" });
  if (method === "GET" && reqBody) return json(400, { error: "A GET request cannot have a body" });
  if (cookies !== undefined && typeof cookies !== "string") return json(400, { error: "cookies must be a string" });

  const extra: Record<string, string> = {};
  if (extra_headers !== undefined) {
    if (!extra_headers || typeof extra_headers !== "object" || Array.isArray(extra_headers)) {
      return json(400, { error: "extra_headers must be an object of strings" });
    }
    for (const [name, value] of Object.entries(extra_headers as Record<string, unknown>)) {
      const canonical = ALLOWED_EXTRA_HEADERS.get(name.toLowerCase());
      if (!canonical) return json(400, { error: `Header not allowed: ${name}` });
      if (typeof value !== "string") return json(400, { error: `Header ${canonical} must be a string` });
      extra[canonical] = value;
    }
  }

  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent":   "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      "Accept":       "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      ...(cookies ? { "Cookie": cookies } : {}),
      ...extra,
    };
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const setCookies: string[] = [];
    let current = target;
    let currentMethod = method;
    let currentBody = reqBody ? reqBody : undefined;

    for (let hop = 0; ; hop++) {
      const upstream = await fetch(current.toString(), {
        method: currentMethod,
        headers,
        ...(currentBody !== undefined ? { body: currentBody } : {}),
        redirect: "manual",
        signal,
      });
      setCookies.push(...setCookiesOf(upstream));

      const location = upstream.headers.get("location");
      if (upstream.status >= 300 && upstream.status < 400 && location) {
        // Each hop is re-checked against the same rule; a redirect off the RRC host is never followed.
        const next = parseEwaUrl(location, current);
        if (!next) {
          await upstream.body?.cancel().catch(() => {});
          return json(502, { error: `Upstream redirected outside https://${EWA_HOST}; not followed`, status: upstream.status });
        }
        if (hop >= MAX_REDIRECTS) {
          await upstream.body?.cancel().catch(() => {});
          return json(502, { error: `Too many redirects (more than ${MAX_REDIRECTS})` });
        }
        await upstream.body?.cancel().catch(() => {});
        // Same method rewrite as fetch's own redirect handling: 303, and 301/302 after a POST, continue as GET.
        if (upstream.status === 303 || ((upstream.status === 301 || upstream.status === 302) && currentMethod === "POST")) {
          currentMethod = "GET";
          currentBody = undefined;
        }
        current = next;
        continue;
      }

      const html = await upstream.text();
      // All Set-Cookie headers (every hop) so the caller can maintain sessions.
      return json(200, { html, status: upstream.status, set_cookie: setCookies });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return json(502, { error: msg });
  }
}
