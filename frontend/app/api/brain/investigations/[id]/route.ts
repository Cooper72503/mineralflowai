import { NextRequest, NextResponse } from "next/server";
import { createSupabaseFromRouteRequest } from "@/lib/supabase/from-route-request";

/** One investigation for its owner: live progress while it runs; with ?full=1 the result, ledger and audit. */
export const dynamic = "force-dynamic";
// Never serve a cached database read: status, progress and results change while the page polls.
export const fetchCache = "force-no-store";
export const revalidate = 0;
const headers = { "Cache-Control": "private, no-store" };
const LIGHT = "id,kind,title,status,stage,turns,cost_usd,max_usd,model,outcome,request_json,progress_json,documents_json,error_summary,attempts,started_at,finished_at,created_at,updated_at";

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const db = await createSupabaseFromRouteRequest(request);
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Not authenticated" }, { status: 401, headers });
  if (!/^[0-9a-f-]{36}$/i.test(params.id)) return NextResponse.json({ error: "Invalid investigation identifier" }, { status: 400, headers });
  const full = request.nextUrl.searchParams.get("full") === "1";
  const r = await db.from("brain_investigations").select(full ? `${LIGHT},result_json,audit_md` : LIGHT).eq("id", params.id).eq("user_id", user.id).maybeSingle();
  if (r.error) return NextResponse.json({ error: "Investigation unavailable" }, { status: 503, headers });
  if (!r.data) return NextResponse.json({ error: "Investigation not found" }, { status: 404, headers });
  return NextResponse.json({ data: r.data }, { headers });
}
