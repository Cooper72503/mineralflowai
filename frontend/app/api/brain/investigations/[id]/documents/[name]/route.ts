import { NextRequest, NextResponse } from "next/server";
import { createSupabaseFromRouteRequest } from "@/lib/supabase/from-route-request";

/** A document an investigation retrieved, for its owner: a short-lived signed link to the stored copy. */
export const dynamic = "force-dynamic";
// Never serve a cached database read: status, progress and results change while the page polls.
export const fetchCache = "force-no-store";
export const revalidate = 0;
export async function GET(request: NextRequest, { params }: { params: { id: string; name: string } }) {
  const db = await createSupabaseFromRouteRequest(request);
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!/^[0-9a-f-]{36}$/i.test(params.id) || !/^[0-9a-f]{64}\.(pdf|png)$/.test(params.name)) return NextResponse.json({ error: "Invalid document" }, { status: 400 });
  const r = await db.from("brain_investigations").select("documents_json").eq("id", params.id).eq("user_id", user.id).maybeSingle();
  const doc = (r.data?.documents_json as { name: string; storagePath: string | null }[] | undefined)?.find(d => d.name === params.name);
  if (!doc?.storagePath) return NextResponse.json({ error: "Document not found" }, { status: 404 });
  const signed = await db.storage.from("brain-documents").createSignedUrl(doc.storagePath, 600);
  if (signed.error || !signed.data) return NextResponse.json({ error: "Document unavailable" }, { status: 503 });
  return NextResponse.redirect(signed.data.signedUrl, 302);
}
