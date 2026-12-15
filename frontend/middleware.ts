import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { getSupabasePublicConfig } from "@/lib/supabase/env";
import { routeAccess } from "@/lib/auth/route-access";

/**
 * Session gate (Phase 0 P0-B R1). Every path outside the public allow-list (lib/auth/route-access.ts) needs a
 * signed-in user, validated with supabase.auth.getUser():
 *  - pages without one redirect to /login;
 *  - /api/* without one answers 401 { ok: false, error: "Not authenticated." }.
 * Any error or timeout while checking counts as no session (fail closed). Route handlers and the (app) layout keep
 * their own checks.
 *
 * Identity is the Supabase session cookie, refreshed here with @supabase/ssr's standard pattern. For /api/* a
 * request whose cookies carry no valid session may instead present `Authorization: Bearer <user access token>`,
 * validated the same way; that is the identity rule the route handlers already use
 * (lib/supabase/from-route-request.ts, app/api/billing/checkout).
 *
 * x-pathname is set on the forwarded request headers (what the (app) layout reads with headers()), overwriting
 * anything the client sent, and on the response as before.
 */

const AUTH_TIMEOUT_MS = 4000;

function forward(request: NextRequest): NextResponse {
  const headers = new Headers(request.headers);
  headers.set("x-pathname", request.nextUrl.pathname);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("x-pathname", request.nextUrl.pathname);
  return response;
}

async function withTimeout<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("auth timeout")), AUTH_TIMEOUT_MS); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function bearerToken(request: NextRequest): string {
  const raw = request.headers.get("authorization")?.trim() ?? "";
  return /^Bearer\s+/i.test(raw) ? raw.replace(/^Bearer\s+/i, "").trim() : "";
}

export async function middleware(request: NextRequest) {
  const access = routeAccess(request.nextUrl.pathname);
  if (access === "public") return forward(request);

  let response = forward(request);
  let signedIn = false;
  try {
    const cfg = getSupabasePublicConfig();
    if (!cfg.ok) throw new Error("Supabase is not configured");
    const supabase = createServerClient(cfg.url, cfg.anonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = forward(request);
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    });

    const { data, error } = await withTimeout(supabase.auth.getUser());
    signedIn = !error && !!data?.user;

    if (!signedIn && access === "api") {
      const token = bearerToken(request);
      if (token) {
        const bearer = await withTimeout(supabase.auth.getUser(token));
        signedIn = !bearer.error && !!bearer.data?.user;
      }
    }
  } catch {
    signedIn = false;
  }

  if (signedIn) return response;

  const denied = access === "api"
    ? NextResponse.json({ ok: false, error: "Not authenticated." }, { status: 401 })
    : NextResponse.redirect(new URL("/login", request.url));
  // Keep any cookie changes the session check made (for example a cleared, invalid session).
  response.cookies.getAll().forEach(c => denied.cookies.set(c));
  return denied;
}

export const config = {
  matcher: [
    // Everything except build assets, the image optimizer, the favicon and top-level image files. A dynamic route
    // whose last segment merely ends in an image extension (for example /api/.../x.png) still goes through the gate.
    "/((?!_next/static|_next/image|favicon.ico|[^/]+\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
