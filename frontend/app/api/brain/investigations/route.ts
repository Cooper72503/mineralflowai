import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseFromRouteRequest } from "@/lib/supabase/from-route-request";
import { normalizeApi, OBJECTIVE_MAX, subjectRequest, titleFor, type InvestigationRequest } from "@/lib/brain/requests";

/**
 * Deep geological investigations: start one (a subject named by API number, RRC
 * lease or location with the requester's objective; a well, field, opportunity
 * discovery, or a Mineral Finder prospect) and list the signed-in user's investigations.
 * The work runs on the worker; this route only validates and queues it.
 */
export const dynamic = "force-dynamic";
// Never serve a cached database read: status, progress and results change while the page polls.
export const fetchCache = "force-no-store";
export const revalidate = 0;
const headers = { "Cache-Control": "private, no-store" };
const text = (max: number) => z.string().trim().min(1).max(max);
const Input = z.object({
  requestKey: z.string().uuid(),
  kind: z.enum(["well", "field", "discover", "prospect", "api", "lease", "location"]),
  api: z.string().trim().max(20).optional(),
  field: text(120).optional(),
  county: text(40).regex(/^[A-Za-z .'-]+$/).optional(),
  formation: text(80).optional(),
  question: z.string().trim().max(1500).optional(),
  finderRunId: z.string().uuid().optional(),
  objective: z.string().trim().max(OBJECTIVE_MAX).optional(),
  district: z.string().trim().max(12).optional(),
  lease: z.string().trim().max(12).optional(),
  leaseType: z.enum(["oil", "gas"]).optional(),
  lat: z.number().finite().optional(),
  lng: z.number().finite().optional(),
  radiusMiles: z.number().finite().optional(),
  logs: z.array(z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/), name: z.string().trim().min(1).max(120) }).strict()).max(10).optional(),
}).strict();

export async function POST(request: NextRequest) {
  const db = await createSupabaseFromRouteRequest(request);
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Not authenticated" }, { status: 401, headers });
  if (process.env.MINERALFLOW_BRAIN_ENABLED !== "true") return NextResponse.json({ error: "Deep geological investigation is not enabled on this deployment." }, { status: 503, headers });
  const parsed = Input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Provide a valid investigation request." }, { status: 400, headers });
  const i = parsed.data, question = i.question || undefined;
  let req: InvestigationRequest, title: string;
  if (i.kind === "api" || i.kind === "lease" || i.kind === "location") {
    const s = subjectRequest(i.kind === "api" ? { kind: "api", api: i.api, objective: i.objective } : i.kind === "lease" ? { kind: "lease", district: i.district, lease: i.lease, leaseType: i.leaseType, objective: i.objective } : { kind: "location", lat: i.lat, lng: i.lng, radiusMiles: i.radiusMiles, objective: i.objective });
    if (!s.ok) return NextResponse.json({ error: s.error }, { status: 400, headers });
    req = s.request; title = s.title;
  } else if (i.kind === "well" || i.kind === "prospect") {
    const api10 = normalizeApi(i.api ?? "");
    if (!api10) return NextResponse.json({ error: "Enter a Texas API number, for example 42-165-00002." }, { status: 400, headers });
    if (i.kind === "well") { req = { kind: "well", api10, question }; title = titleFor(req); }
    else {
      if (!i.finderRunId) return NextResponse.json({ error: "A prospect investigation needs its Mineral Finder run." }, { status: 400, headers });
      const run = await db.from("mineral_finder_jobs").select("result_json").eq("id", i.finderRunId).eq("user_id", user.id).maybeSingle();
      const p = (run.data?.result_json as { prospects?: { api: string; score?: number; formation?: string | null; geologicalAssessment?: string; well?: { status?: string; association?: { fieldName?: string | null } | null } }[] } | null)?.prospects?.find(x => x.api === api10);
      if (!p) return NextResponse.json({ error: "That prospect is not in this Mineral Finder run." }, { status: 404, headers });
      const field = p.well?.association?.fieldName ?? null;
      req = { kind: "prospect", api10, finderRunId: i.finderRunId, question, screening: { field, formation: p.formation ?? null, status: p.well?.status ?? null, score: p.score ?? null, summary: p.geologicalAssessment?.slice(0, 300) ?? null } };
      title = titleFor(req);
    }
  } else if (i.kind === "field") {
    if (!i.field || !i.county) return NextResponse.json({ error: "Enter the field name and its county." }, { status: 400, headers });
    req = { kind: "field", field: i.field.toUpperCase(), county: i.county.toUpperCase(), question };
    title = titleFor(req);
  } else {
    if (!i.county) return NextResponse.json({ error: "Enter the county to search." }, { status: 400, headers });
    req = { kind: "discover", county: i.county.toUpperCase(), field: i.field?.toUpperCase(), formation: i.formation, question };
    title = titleFor(req);
  }
  // Attached logs must be files this user uploaded; each is checked in their private folder.
  if (i.logs?.length) {
    const listed = await db.storage.from("brain-uploads").list(user.id, { limit: 1000 });
    if (listed.error) return NextResponse.json({ error: "Attached logs could not be checked. Confirm migration 046 is applied." }, { status: 503, headers });
    const have = new Map((listed.data ?? []).map(f => [f.name, f]));
    const missing = i.logs.filter(l => !have.has(`${l.sha256}.las`));
    if (missing.length) return NextResponse.json({ error: `Upload ${missing.map(l => l.name).join(", ")} again; the file is not in your uploads.` }, { status: 400, headers });
    req = { ...req, logs: i.logs.map(l => ({ sha256: l.sha256, name: l.name, path: `${user.id}/${l.sha256}.las`, bytes: Number((have.get(`${l.sha256}.las`)?.metadata as { size?: number } | undefined)?.size ?? 0) })) };
  }
  const r = await db.rpc("enqueue_brain_investigation", { p_key: i.requestKey, p_kind: req.kind, p_request: req, p_title: title.slice(0, 200) });
  if (r.error || !r.data) {
    const m = r.error?.message ?? "";
    const status = /not enabled for this account/.test(m) ? 403 : /already in progress|Daily limit|already used/.test(m) ? 409 : 503;
    return NextResponse.json({ error: status === 503 ? `The investigation could not be queued. Retry; if it persists, confirm migrations 045 and 047 are applied. ${m}` : m }, { status, headers });
  }
  return NextResponse.json({ id: r.data, title }, { status: 202, headers });
}

export async function GET(request: NextRequest) {
  const db = await createSupabaseFromRouteRequest(request);
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Not authenticated" }, { status: 401, headers });
  const enabled = process.env.MINERALFLOW_BRAIN_ENABLED === "true";
  const access = enabled ? await db.rpc("brain_access") : { data: false, error: null };
  const r = await db.from("brain_investigations").select("id,kind,title,status,stage,turns,cost_usd,outcome,created_at,finished_at,recommendation:result_json->finding->>recommendation")
    .eq("user_id", user.id).order("created_at", { ascending: false }).limit(25);
  if (r.error) return NextResponse.json({ enabled, operator: false, data: [], error: enabled ? "Investigation history unavailable; confirm migration 045 is applied." : undefined }, { headers });
  return NextResponse.json({ enabled, operator: access.data === true, data: r.data }, { headers });
}
