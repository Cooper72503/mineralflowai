import { NextRequest, NextResponse } from "next/server";
import { createSupabaseFromRouteRequest } from "@/lib/supabase/from-route-request";
import { buildReport, type InvestigationInput } from "@/lib/brain/report/model";
import { renderInvestigationReport } from "@/lib/brain/report/pdf";

/** The Geological Investigation Report as a PDF, for the investigation's owner. Built from the stored result; nothing is added. */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  const db = await createSupabaseFromRouteRequest(request);
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!/^[0-9a-f-]{36}$/i.test(params.id)) return NextResponse.json({ error: "Invalid investigation identifier" }, { status: 400 });
  const r = await db.from("brain_investigations").select("id,kind,title,status,request_json,result_json,model,cost_usd,turns,started_at,finished_at,outcome").eq("id", params.id).eq("user_id", user.id).maybeSingle();
  if (r.error) return NextResponse.json({ error: "Investigation unavailable" }, { status: 503 });
  if (!r.data) return NextResponse.json({ error: "Investigation not found" }, { status: 404 });
  if (!r.data.result_json) return NextResponse.json({ error: "The investigation has not finished" }, { status: 409 });
  const d = r.data;
  const input: InvestigationInput = { id: d.id, title: d.title, kind: d.kind, request: d.request_json, model: d.model, costUsd: Number(d.cost_usd), turns: d.turns, startedAt: d.started_at, finishedAt: d.finished_at, outcome: d.outcome, result: d.result_json };
  const pdf = await renderInvestigationReport(buildReport(input));
  return new NextResponse(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="geological-report-${d.id.slice(0, 8)}.pdf"`, "Cache-Control": "private, no-store" } });
}
