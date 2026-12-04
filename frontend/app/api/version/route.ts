import { NextResponse } from "next/server";

/**
 * The commit this deployment was built from, so a release can be confirmed against the running site rather than a
 * local build. Vercel supplies VERCEL_GIT_COMMIT_SHA, VERCEL_GIT_COMMIT_REF and VERCEL_ENV; elsewhere they are null.
 */
export const dynamic = "force-dynamic";

export function GET() {
  const e = process.env;
  return NextResponse.json(
    { commit: e.VERCEL_GIT_COMMIT_SHA ?? null, ref: e.VERCEL_GIT_COMMIT_REF ?? null, environment: e.VERCEL_ENV ?? null },
    { headers: { "Cache-Control": "no-store" } },
  );
}
