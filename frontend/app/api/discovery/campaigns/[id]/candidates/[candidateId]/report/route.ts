import { NextRequest, NextResponse } from "next/server";
import { createSupabaseFromRouteRequest } from "@/lib/supabase/from-route-request";
import { loadCampaignReportInput, UUID } from "@/lib/brain/report/campaign-load";
import { buildOpportunityReport } from "@/lib/brain/report/opportunity";

/**
 * The Opportunity Report of one campaign candidate for the campaign's owner: a PDF, or with ?format=json the report
 * model the website renders. Read through the user's own session (row-level security) and filtered by the user's id.
 */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest, { params }: { params: { id: string; candidateId: string } }) {
  const db = await createSupabaseFromRouteRequest(request);
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Not authenticated" }, { status: 401, headers });
  if (!UUID.test(params.id) || !UUID.test(params.candidateId)) return NextResponse.json({ error: "Invalid identifier" }, { status: 400, headers });
  const r = await loadCampaignReportInput(db, user.id, params.id, { candidateId: params.candidateId });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers });
  const { campaign, candidates: [k], investigations } = r.input;
  const inv = k.investigationId ? investigations.find(x => x.id === k.investigationId) ?? null : null;
  const o = buildOpportunityReport({ campaign: { id: campaign.id, query: campaign.query, spec: campaign.spec }, candidate: k,
    investigation: inv ?? (k.investigationId ? { id: k.investigationId, title: "Deep investigation", status: k.deepStatus === "queued" || k.deepStatus === "running" ? k.deepStatus : "unavailable", outcome: null, input: null } : null), preparedAt: r.input.preparedAt });
  if (request.nextUrl.searchParams.get("format") === "json") return NextResponse.json({ data: o }, { headers });
  const { renderOpportunityReport } = await import("@/lib/brain/report/opportunity-pdf");
  const pdf = await renderOpportunityReport(o);
  return new NextResponse(new Uint8Array(pdf), { headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="opportunity-report-${params.candidateId.slice(0, 8)}.pdf"` } });
}
