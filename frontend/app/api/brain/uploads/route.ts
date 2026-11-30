import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseFromRouteRequest } from "@/lib/supabase/from-route-request";
import { parseLas } from "@/lib/geology/ingest/las";
import { normalizeLog, ROLE_LABEL } from "@/lib/geology/ingest/curves";

/**
 * Digital logs (LAS 1.2 or 2.0) a user attaches to a deep investigation. The file is read first: one that the
 * LAS reader cannot interpret is refused with the reasons, never stored. Accepted files are kept privately under
 * brain-uploads/<user id>/<sha256>.las and summarised (well, depth range, recognised curves).
 */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const MAX_BYTES = 25 * 1024 * 1024;

function summary(text: string) {
  const las = parseLas(text), norm = normalizeLog(las);
  const d = norm.depthFt;
  return { las, info: { well: las.wellName, api10: las.api10, logDate: las.date, version: las.version, samples: las.rows.length,
    depthFt: d.length ? [Math.round(Math.min(d[0], d.at(-1)!)), Math.round(Math.max(d[0], d.at(-1)!))] : null,
    curves: norm.mapping.map(m => `${ROLE_LABEL[m.role]} (${m.mnemonic})`), unavailable: norm.unavailable.map(u => u.reason), warnings: las.warnings } };
}

export async function POST(request: NextRequest) {
  const db = await createSupabaseFromRouteRequest(request);
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Not authenticated" }, { status: 401, headers });
  const access = await db.rpc("brain_access");
  if (access.data !== true) return NextResponse.json({ error: "Deep geological investigation is not enabled for this account." }, { status: 403, headers });
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Attach a LAS file." }, { status: 400, headers });
  if (!/\.las$/i.test(file.name)) return NextResponse.json({ error: "Only LAS files (.las) can be attached." }, { status: 400, headers });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "The file is larger than 25 MB." }, { status: 413, headers });
  const bytes = Buffer.from(await file.arrayBuffer());
  const { las, info } = summary(bytes.toString("latin1"));
  if (las.errors.length) return NextResponse.json({ error: "The file could not be read as LAS 1.2 or 2.0.", problems: las.errors.slice(0, 8) }, { status: 422, headers });
  if (!info.curves.length) return NextResponse.json({ error: "The file has no curve MineralFlow recognises (density, neutron, sonic, resistivity, gamma ray or caliper).", problems: info.unavailable }, { status: 422, headers });
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const path = `${user.id}/${sha256}.las`;
  const up = await db.storage.from("brain-uploads").upload(path, bytes, { contentType: "text/plain", upsert: true });
  if (up.error) return NextResponse.json({ error: `The file could not be stored: ${up.error.message}. Confirm migration 046 is applied.` }, { status: 503, headers });
  return NextResponse.json({ sha256, name: file.name.slice(0, 120), bytes: bytes.length, ...info }, { status: 201, headers });
}
