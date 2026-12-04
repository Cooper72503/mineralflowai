/**
 * Run the pre-registered Texas validation (docs/validation/raster-log-texas-pairs-protocol-2026-12-02.md) on the
 * Gaines County San Andres image/LAS pairs held in MineralFlow's log library.
 *
 *   npx tsx --env-file=.env.local scripts/validate-raster-pairs.ts [--pairs docs/welllogs/gaines-san-andres-validation-pairs.csv] [--out <dir>]
 *       [--arm hybrid --kansas-candidates gamma_ray,sonic --cap 10]
 *
 * --arm hybrid runs the frozen hybrid instead (docs/validation/raster-log-hybrid-protocol-2026-12-02.md): the same
 * pairs, tracks and comparison, with the vision model configured in the environment (MINERALFLOW_VISION_PROVIDER /
 * MINERALFLOW_VISION_MODEL, else the reasoning provider) proposing the layout, verified by rules H1–H7. Model spend is
 * capped at --cap dollars (default 10). --kansas-candidates names the families that met P1 and P2 in the hybrid Kansas
 * arm (from docs/validation/raster-log-hybrid-kansas-results-2026-12-02.md); for them 3 usable Texas curves, all
 * meeting every criterion, confirm; any other family needs 5 such wells. The held-out set is run once per frozen
 * version: the output directory is named by model id and prompt version, and an existing result is never overwritten.
 * Admission (RASTER_VALIDATION.hybrid) stays a code change made by a person.
 *
 * For every wireline pair whose image and LAS are both held: checks the LAS is the original recording of the run,
 * digitizes each curve family the LAS carries from the image (track by the API standard, scale read on the log,
 * depth from the log's own numbers — nothing supplied by a person), and compares with the LAS curve. Writes
 * results.json and results.md, every number included. It never changes the validation gate: when Texas results
 * revoke a family it says so and exits 3, and the change is made in code (RASTER_VALIDATION) by a person.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseLas } from "../lib/geology/ingest/las";
import { compareCurve, lasEligibility, lasFamilies, STANDARD_TRACK, texasDecision, type Comparison, type Family } from "../lib/geology/ingest/raster-compare";
import { existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { digitizeScanBytes, RASTER_VALIDATION, tesseractEngine } from "../lib/geology/ingest/raster-log";
import { logLibrary } from "../lib/geology/welllogs/sources";
import { newBudget } from "../lib/brain/inference/budget";
import { PROMPT_VERSION, visionHook, visionModelFromEnv, visionPrices, type HybridRecord, type VisionHook, type VisionReply } from "../lib/geology/ingest/log-vision";

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const pairsPath = path.resolve(opt("--pairs") ?? path.join(__dirname, "../../docs/welllogs/gaines-san-andres-validation-pairs.csv"));
const arm = opt("--arm") ?? "digitizer";
if (arm !== "digitizer" && arm !== "hybrid") throw Error("--arm is digitizer or hybrid");
const kansasCandidates = new Set((opt("--kansas-candidates") ?? "").split(",").map(s => s.trim()).filter(Boolean));
const capUsd = Number(opt("--cap") ?? 10);

/** The vision model could not be used for a hybrid attempt: the run stops before anything is recorded. */
class ModelUnavailable extends Error {}

/** The frozen hybrid's vision layer, with its spend capped and recorded. */
function hybridArm() {
  const model = visionModelFromEnv();
  if (!model) throw Error("--arm hybrid needs a vision model: set MINERALFLOW_VISION_PROVIDER (and MINERALFLOW_VISION_MODEL) or MINERALFLOW_MODEL_PROVIDER.");
  const prices = visionPrices(model);
  if (!prices) throw Error(`No token prices for ${model.provider}/${model.id} (set MINERALFLOW_VISION_PRICES); the spend cap cannot be enforced.`);
  const budget = newBudget(capUsd), replies = new Map<string, VisionReply>(), calls: { at: string; model: string; costUsd: number }[] = [];
  const hook: VisionHook = visionHook({ model, prices, budget, cache: { get: k => replies.get(k), set: (k, r) => replies.set(k, r) }, onCall: c => { calls.push({ at: new Date().toISOString(), model: c.model, costUsd: c.costUsd }); } });
  return { model, hook, budget, calls };
}
const hybrid = arm === "hybrid" ? hybridArm() : null;
const outDir = path.resolve(opt("--out") ?? path.join(__dirname, "../../docs/validation/texas-pairs-results", ...(hybrid ? [`hybrid-${hybrid.model.id}-${PROMPT_VERSION}`] : [])));
if (hybrid && existsSync(path.join(outDir, "results.json"))) throw Error(`${outDir} already holds this frozen version's held-out result; the Texas set is run once per frozen version.`);

function csv(text: string): Record<string, string>[] {
  const rows: string[][] = []; let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true; else if (ch === ",") { row.push(cell); cell = ""; } else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; } else if (ch !== "\r") cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [h, ...body] = rows; return body.filter(r => r.length === h.length).map(r => Object.fromEntries(h.map((k, i) => [k, r[i]])));
}

type Run = { pair: number; api: string; family: Family; lasCurve: string; usable: boolean; refusal: string[]; scaleRead: string | null; scaleUsed: { left: number; right: number; log: boolean } | null; tiePoints: number; compare: Comparison | null; secs: number;
  hybrid?: Pick<HybridRecord, "outcome" | "modelId" | "answeredBy" | "promptVersion" | "costUsd" | "cached" | "curve" | "rules" | "proposal"> | null };

async function main() {
  const { createClient } = await import("@supabase/supabase-js");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw Error("Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (run with --env-file=.env.local).");
  const lib = logLibrary(createClient(url, key, { auth: { persistSession: false } }), null);
  const pairs = csv(readFileSync(pairsPath, "utf8"));
  const status: { pair: number; api: string; status: string; detail?: string }[] = [], runs: Run[] = [];
  const ocr = await tesseractEngine();
  try {
    for (const p of pairs) {
      const n = Number(p.pair), api = p.api;
      if (p.use !== "curve validation") { status.push({ pair: n, api, status: "excluded", detail: "mud log: not a wireline curve" }); continue; }
      const held = await lib.find({ catalogIds: [p.image_file, p.las_file] });
      const img = held.find(h => h.catalogId === p.image_file), lasF = held.find(h => h.catalogId === p.las_file);
      if (!img || !lasF) { status.push({ pair: n, api, status: "not_held", detail: `${img ? "" : `image ${p.image_file} `}${lasF ? "" : `LAS ${p.las_file}`}`.trim() }); continue; }
      const las = parseLas(Buffer.from((await lib.read(lasF.sha256)).bytes).toString("latin1"));
      const elig = lasEligibility(las, p.log_date);
      if (!elig.eligible) { status.push({ pair: n, api, status: "ineligible", detail: elig.reasons.join("; ") }); continue; }
      const fams = lasFamilies(las);
      if (!fams.length) { status.push({ pair: n, api, status: "no_validated_family_curves", detail: `LAS curves: ${las.curves.map(c => c.mnemonic).join(",")}` }); continue; }
      const image = (await lib.read(img.sha256)).bytes;
      status.push({ pair: n, api, status: "run", detail: fams.map(f => `${f.family}:${f.mnemonic}`).join(", ") });
      for (const f of fams) {
        const t0 = Date.now(), tr = STANDARD_TRACK[f.family];
        try {
          const res = await digitizeScanBytes(image, { page: 1, track: tr.track, trackSpan: tr.span, mnemonic: f.mnemonic, unit: f.unit, ocr, scale: null, vision: hybrid?.hook ?? null });
          // A hybrid attempt whose model call failed (transport, billing) or whose budget ran out was read without the
          // model: it is not a reading of the frozen hybrid, so the run stops and records nothing.
          const vm = hybrid ? res.evidence.qc.find(q => q.check === "visual_metadata") : undefined;
          if (vm && /^not used: (the vision model call failed|the investigation's model budget)/.test(vm.detail)) throw new ModelUnavailable(`pair ${n} ${f.family}: ${vm.detail}`);
          const h = res.hybrid;
          const failed = res.evidence.qc.filter(q => res.evidence.blockingChecks.includes(q.check) && !q.passed && q.check !== "extractor_validated").map(q => `${q.check}: ${q.detail.slice(0, 160)}`);
          const usable = !failed.length && res.curve.some(c => c.value !== null);
          const sc = res.evidence.curves[0]?.scale ?? null;
          const compare = sc ? compareCurve({ curve: res.curve, scale: sc, depthResidualFt: res.evidence.depthCalibration.residualFt, las, lasIndex: f.index, family: f.family }) : null;
          runs.push({ pair: n, api, family: f.family, lasCurve: f.mnemonic, usable, refusal: failed, scaleRead: res.scaleRead ? `${res.scaleRead.left}..${res.scaleRead.right}${res.scaleRead.log ? " log" : ""}` : null, scaleUsed: sc, tiePoints: res.evidence.depthCalibration.tiePoints, compare, secs: (Date.now() - t0) / 1000,
            ...(hybrid ? { hybrid: h ? { outcome: h.outcome, modelId: h.modelId, answeredBy: h.answeredBy, promptVersion: h.promptVersion, costUsd: h.costUsd, cached: h.cached, curve: h.curve, rules: h.rules, proposal: h.proposal } : null } : {}) });
        } catch (e) { if (e instanceof ModelUnavailable) throw e; runs.push({ pair: n, api, family: f.family, lasCurve: f.mnemonic, usable: false, refusal: [`error: ${e instanceof Error ? e.message : String(e)}`], scaleRead: null, scaleUsed: null, tiePoints: 0, compare: null, secs: (Date.now() - t0) / 1000 }); }
        const r = runs.at(-1)!;
        console.log(`pair ${n} ${api} ${f.family}: ${r.usable ? `usable, all criteria ${r.compare?.allPass ? "met" : "NOT met"}` : `refused (${r.refusal[0] ?? "no values"})`}`);
      }
    }
  } finally { await ocr.terminate?.(); }

  const families = [...new Set(runs.map(r => r.family))];
  const summary = families.map(f => {
    const all = runs.filter(r => r.family === f), usable = all.filter(r => r.usable && r.compare);
    const vals = (k: keyof Comparison) => usable.map(r => r.compare![k] as number).filter(Number.isFinite).sort((a, b) => a - b);
    const med = (xs: number[]) => (xs.length ? xs[Math.floor(xs.length / 2)] : null), max = (xs: number[]) => (xs.length ? Math.max(...xs.map(Math.abs)) : null);
    // Arm hybrid: a Kansas candidate (P1 and P2 in the hybrid Kansas arm) is confirmed by 3 Texas wells, anything else needs 5.
    const kansas = hybrid ? kansasCandidates.has(f) : RASTER_VALIDATION.passed[f] === true;
    const decision = texasDecision(kansas, usable.map(r => ({ api10: r.api, allPass: r.compare!.allPass })));
    const rules = hybrid ? Object.fromEntries(["H0", "H1", "H2", "H3", "H4", "H5", "H6", "H7"].map(id => [id, all.filter(r => r.hybrid?.rules.some(x => x.rule === id && !x.passed)).length])) : undefined;
    return { family: f, attempted: all.length, usable: usable.length, refused: all.length - usable.length, refusalReasons: all.filter(r => !r.usable).map(r => r.refusal[0] ?? "no values"),
      depth: { D1_residualFt_median: med(vals("D1_residualFt")), D1_max: max(vals("D1_residualFt")), D2_lagFt_median: med(vals("D2_lagFt")), D2_maxAbs: max(vals("D2_lagFt")) },
      error: { C1_r_median: med(vals("C1_r")), E1_pctSpan_median: med(vals("E1_medianPctSpan")), E2_pctSpan_max: max(vals("E2_p90PctSpan")) },
      scale: { gain: usable.map(r => r.compare!.diagnostic.gain), offsetPctSpan: usable.map(r => r.compare!.diagnostic.offsetPctSpan), read: usable.map(r => r.scaleRead) },
      coverage: { V1_median: med(vals("V1_coverage")) }, wrongCurve: usable.filter(r => r.compare!.diagnostic.wrongCurve).length,
      kansasPassed: kansas, decision, ...(rules ? { refusedByRule: rules, notAsked: all.filter(r => !r.hybrid).length } : {}) };
  });
  mkdirSync(outDir, { recursive: true });
  const result = { protocol: "docs/validation/raster-log-texas-pairs-protocol-2026-12-02.md", ranAt: new Date().toISOString(), kansasValidation: RASTER_VALIDATION, arm,
    ...(hybrid ? { hybridProtocol: "docs/validation/raster-log-hybrid-protocol-2026-12-02.md", commit: (() => { try { return execSync("git rev-parse HEAD", { cwd: __dirname }).toString().trim(); } catch { return null; } })(), visionModel: `${hybrid.model.provider}/${hybrid.model.id}`, promptVersion: PROMPT_VERSION, kansasCandidates: [...kansasCandidates], spend: { capUsd, spentUsd: hybrid.budget.spentUsd, calls: hybrid.calls } } : {}),
    status, runs, summary };
  writeFileSync(path.join(outDir, "results.json"), JSON.stringify(result, null, 2));
  const md = [`# Texas San Andres digitizer validation — results (${result.ranAt.slice(0, 10)})`, "", `Protocol: \`${result.protocol}\` (pre-registered). Every number is reported.`, "",
    ...(hybrid ? [`Arm: hybrid (\`docs/validation/raster-log-hybrid-protocol-2026-12-02.md\`), vision model ${hybrid.model.provider}/${hybrid.model.id}, prompt version ${PROMPT_VERSION}; Kansas candidates: ${[...kansasCandidates].join(", ") || "none"}; model spend $${hybrid.budget.spentUsd.toFixed(2)} of $${capUsd} over ${hybrid.calls.length} call(s).`, "",
      "Refusals by verification rule (curves refused by each rule; a curve can fail several):", "", ...summary.map(s => `- ${s.family}: ${Object.entries(s.refusedByRule ?? {}).map(([k, v]) => `${k} ${v}`).join(", ")}; model not asked ${s.notAsked ?? 0}`), ""] : []),
    "## Pairs", "", "| Pair | API | Status | Detail |", "|---|---|---|---|", ...status.map(s => `| ${s.pair} | ${s.api} | ${s.status} | ${s.detail ?? ""} |`), "",
    "## By curve family", "", "| Family | Attempted | Usable | Depth fit D1 median/max (ft) | Depth lag D2 median/max (ft) | r median | Typical error E1 median (% span) | Large error E2 max (% span) | Coverage V1 median | Wrong curve | Kansas | Texas verdict |", "|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...summary.map(s => `| ${s.family} | ${s.attempted} | ${s.usable} | ${s.depth.D1_residualFt_median ?? "—"} / ${s.depth.D1_max ?? "—"} | ${s.depth.D2_lagFt_median ?? "—"} / ${s.depth.D2_maxAbs ?? "—"} | ${s.error.C1_r_median ?? "—"} | ${s.error.E1_pctSpan_median ?? "—"} | ${s.error.E2_pctSpan_max ?? "—"} | ${s.coverage.V1_median ?? "—"} | ${s.wrongCurve} | ${s.kansasPassed ? "passed" : "not passed"} | ${s.decision.verdict}: ${s.decision.reason} |`),
    "", "## Every curve run", "", "| Pair | API | Family | Usable | Refusal | Scale read | D1 | D2 | r | E1 % | E2 % | V1 | Gain | Offset % | All criteria |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...runs.map(r => `| ${r.pair} | ${r.api} | ${r.family} | ${r.usable ? "yes" : "no"} | ${r.refusal[0]?.replace(/\|/g, "/") ?? ""} | ${r.scaleRead ?? ""} | ${r.compare?.D1_residualFt ?? ""} | ${r.compare?.D2_lagFt ?? ""} | ${r.compare?.C1_r ?? ""} | ${r.compare?.E1_medianPctSpan ?? ""} | ${r.compare?.E2_p90PctSpan ?? ""} | ${r.compare?.V1_coverage ?? ""} | ${r.compare?.diagnostic.gain ?? ""} | ${r.compare?.diagnostic.offsetPctSpan ?? ""} | ${r.compare ? (r.compare.allPass ? "met" : "not met") : ""} |`)].join("\n");
  writeFileSync(path.join(outDir, "results.md"), md + "\n");
  console.log(`wrote ${path.join(outDir, "results.md")}`);
  if (hybrid) { console.log(`hybrid arm: ${summary.map(s => `${s.family} ${s.decision.verdict}`).join("; ")}. Admission, if any, is a code change to RASTER_VALIDATION.hybrid ({ family, visionModelId: "${hybrid.model.id}", promptVersion: "${PROMPT_VERSION}" }).`); return; }
  const revoked = summary.filter(s => s.decision.verdict === "revoked");
  if (revoked.length) { console.error(`ACTION REQUIRED: remove ${revoked.map(r => r.family).join(", ")} from RASTER_VALIDATION.passed (Texas results revoke the Kansas pass).`); process.exit(3); }
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
