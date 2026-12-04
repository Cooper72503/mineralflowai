import { NextRequest, NextResponse } from "next/server";
import { createSupabaseFromRouteRequest } from "@/lib/supabase/from-route-request";
import { loadCampaignReportInput, UUID } from "@/lib/brain/report/campaign-load";
import { buildCampaignReport } from "@/lib/brain/report/campaign";

/**
 * The Discovery Campaign Report for the campaign's owner: a PDF, or with ?format=json the report model the website
 * renders. Read through the user's own session (row-level security) and filtered by the user's id; never the service role.
 */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const db = await createSupabaseFromRouteRequest(request);
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Not authenticated" }, { status: 401, headers });
  if (!UUID.test(params.id)) return NextResponse.json({ error: "Invalid campaign identifier" }, { status: 400, headers });
  const r = await loadCampaignReportInput(db, user.id, params.id);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers });
  const m = buildCampaignReport(r.input);
  if (request.nextUrl.searchParams.get("format") === "json") return NextResponse.json({ data: m }, { headers });
  const { renderCampaignReport } = await import("@/lib/brain/report/campaign-pdf");
  const pdf = await renderCampaignReport(m, { origin: request.nextUrl.origin });
  return new NextResponse(new Uint8Array(pdf), { headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="discovery-campaign-${params.id.slice(0, 8)}.pdf"` } });
}
