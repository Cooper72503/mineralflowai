import { NextRequest, NextResponse } from "next/server";
import { createSupabaseFromRouteRequest } from "@/lib/supabase/from-route-request";

/** The investigation's complete audit as a Markdown file. */
export const dynamic = "force-dynamic";
// Never serve a cached database read: status, progress and results change while the page polls.
export const fetchCache = "force-no-store";
export const revalidate = 0;
export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const db = await createSupabaseFromRouteRequest(request);
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!/^[0-9a-f-]{36}$/i.test(params.id)) return NextResponse.json({ error: "Invalid investigation identifier" }, { status: 400 });
  const r = await db.from("brain_investigations").select("audit_md,title").eq("id", params.id).eq("user_id", user.id).maybeSingle();
  if (!r.data?.audit_md) return NextResponse.json({ error: "No audit yet" }, { status: 404 });
  return new NextResponse(r.data.audit_md, { headers: { "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": `attachment; filename="investigation-${params.id.slice(0, 8)}.md"`, "Cache-Control": "private, no-store" } });
}
