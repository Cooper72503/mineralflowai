/**
 * Watch for well-log files a person obtained, import them with provenance, and rerun an investigation
 * once they are in.
 *
 *   npx tsx --env-file=.env.local scripts/well-log-inbox.ts --wells <api10,...> [--rerun <investigation id>]
 *       [--inbox <dir>] [--downloads <dir>|none] [--source trrc_imaged_records_manual] [--retrieved-by <who>]
 *       [--interval 30] [--settle-min 15] [--once]
 *
 * Every pass:
 *  1. Lists candidate files: anything in the inbox folder (default ~/MineralFlow-well-log-inbox; a file
 *     inside a folder named by API number belongs to that well), and files in the Downloads folder whose
 *     names contain one of the expected TRRC image file names (no other Downloads file is opened).
 *  2. Waits until a file's size has stopped changing, then imports it (scripts/import-well-logs.ts rules:
 *     TRRC file name → catalog record and well; LAS header API; folder API; otherwise refused).
 *  3. With --rerun, once every expected log is held — or new files arrived and nothing more has arrived
 *     for the settle period — queues the same investigation request again for the same user (one rerun per
 *     set of held files), follows it to the end, prints the outcome and exits.
 * State is kept in <inbox>/.mineralflow-inbox.json so a restart does not re-import or re-queue.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { SOURCE_KINDS, type SourceKind } from "../lib/geology/welllogs/import";
import { importLogFile } from "../lib/geology/welllogs/import-db";
import { apiFromFolders, downloadsDecision, isPartialOrHidden, rerunKey, shouldRerun } from "../lib/geology/welllogs/inbox";
import { catalogSource, logLibrary } from "../lib/geology/welllogs/sources";

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const wells = (opt("--wells") ?? "").split(",").map(a => a.replace(/\D/g, "")).filter(a => /^42\d{8}$/.test(a));
const inbox = path.resolve(opt("--inbox") ?? path.join(os.homedir(), "MineralFlow-well-log-inbox"));
const downloadsArg = opt("--downloads") ?? path.join(os.homedir(), "Downloads");
const downloads = downloadsArg === "none" ? null : path.resolve(downloadsArg);
const rerunOf = opt("--rerun") ?? null;
const source = (opt("--source") ?? "trrc_imaged_records_manual") as SourceKind;
const intervalMs = Number(opt("--interval") ?? 30) * 1000, settleMs = Number(opt("--settle-min") ?? 15) * 60_000;
const once = args.includes("--once");
const log = (s: string) => console.log(`${new Date().toISOString()} ${s}`);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

interface State { files: Record<string, { size: number; mtimeMs: number; status: string; sha256?: string }>; importedSinceRerun: number; lastImportAt: number | null; reruns: { key: string; id: string; at: string }[] }

function walk(dir: string, rel = ""): string[] {
  const out: string[] = [];
  for (const e of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    if (isPartialOrHidden(e.name)) continue;
    const r = path.join(rel, e.name);
    if (e.isDirectory()) out.push(...walk(dir, r)); else if (e.isFile()) out.push(r);
  }
  return out;
}

async function main() {
  if (!wells.length) throw Error("--wells needs one or more 10-digit API numbers.");
  if (!(SOURCE_KINDS as readonly string[]).includes(source)) throw Error(`--source must be one of ${SOURCE_KINDS.join(", ")}`);
  const { createClient } = await import("@supabase/supabase-js");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw Error("Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (run with --env-file=.env.local).");
  const db = createClient(url, key, { auth: { persistSession: false } });
  mkdirSync(inbox, { recursive: true });
  for (const w of wells) mkdirSync(path.join(inbox, w), { recursive: true });
  const statePath = path.join(inbox, ".mineralflow-inbox.json");
  const state: State = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { files: {}, importedSinceRerun: 0, lastImportAt: null, reruns: [] };
  const save = () => writeFileSync(statePath, JSON.stringify(state, null, 2));

  const expected = (await catalogSource(db).search({ api10s: wells, limit: 1000 })).logs;
  const expectedIds = new Set(expected.map(l => l.id));
  type Original = { id: string; user_id: string; kind: string; request_json: Record<string, unknown>; title: string };
  let original: Original | null = null;
  if (rerunOf) {
    const { data, error } = await db.from("brain_investigations").select("id,user_id,kind,request_json,title").eq("id", rerunOf).maybeSingle();
    if (error || !data) throw Error(`Investigation ${rerunOf} not found: ${error?.message ?? "no row"}`);
    original = data as Original;
  }
  const library = logLibrary(db, original?.user_id ?? null);
  log(`watching ${inbox}${downloads ? ` and ${downloads} (TRRC file names only)` : ""} for ${expected.length} log(s) of ${wells.length} well(s)${original ? `; will rerun "${original.title}"` : ""}`);
  log(`expected files: ${[...expectedIds].join(", ")}`);

  const pending = new Map<string, number>(); // path → size seen last pass
  const hinted = new Set<string>();
  for (;;) {
    const candidates: { abs: string; name: string; api10: string | null }[] = [];
    for (const rel of walk(inbox)) candidates.push({ abs: path.join(inbox, rel), name: path.basename(rel), api10: apiFromFolders(rel) });
    if (downloads && existsSync(downloads)) for (const name of readdirSync(downloads)) {
      const d = downloadsDecision(name, expectedIds, wells);
      if (d === "import") candidates.push({ abs: path.join(downloads, name), name, api10: null });
      else if (d === "hint" && !hinted.has(name)) { hinted.add(name); log(`${name} in Downloads mentions an expected well but not a TRRC file name; it was not opened. Move it into ${inbox}/<API number>/ to import it.`); }
    }
    for (const c of candidates) {
      const st = statSync(c.abs);
      const prior = state.files[c.abs];
      if (prior && prior.size === st.size && prior.mtimeMs === st.mtimeMs && prior.status !== "failed") continue;
      if (!once && pending.get(c.abs) !== st.size) { pending.set(c.abs, st.size); continue; } // wait one pass for the size to settle
      pending.delete(c.abs);
      const r = await importLogFile(db, { name: c.name, bytes: readFileSync(c.abs) }, { source, ownerId: null, api10: c.api10,
        detail: { retrievedOn: new Date(st.mtimeMs).toISOString().slice(0, 10), ...(opt("--retrieved-by") ? { retrievedBy: opt("--retrieved-by")! } : {}), url: "https://rrcsearch3.neubus.com/search-profile?profileId=15 (TRRC Oil & Gas Well Logs)", importedBy: "scripts/well-log-inbox.ts" } });
      state.files[c.abs] = { size: st.size, mtimeMs: st.mtimeMs, status: r.status, sha256: r.sha256 };
      // Only files of the investigation's wells count toward a rerun (validation files may share the inbox).
      if (r.status === "imported" && ((r.catalogId && expectedIds.has(r.catalogId)) || (r.api10 && wells.includes(r.api10)))) { state.importedSinceRerun++; state.lastImportAt = Date.now(); }
      log(`${c.name}: ${r.status}${r.catalogId ? ` as ${r.catalogId}` : ""}${r.api10 ? ` (API ${r.api10})` : ""}${r.reason ? ` — ${r.reason}` : ""}${r.warnings?.length ? ` [${r.warnings.join("; ")}]` : ""}`);
      save();
    }
    const held = await library.find({ catalogIds: [...expectedIds] });
    if (original && shouldRerun({ expected: expectedIds.size, held: held.length, importedSinceRerun: state.importedSinceRerun, lastImportAt: state.lastImportAt, now: Date.now(), settleMs })) {
      const k = rerunKey(original.id, held.map(h => h.sha256));
      const busy = await db.from("brain_investigations").select("id").eq("user_id", original.user_id).in("status", ["queued", "running"]);
      if (busy.error) log(`could not check for a running investigation: ${busy.error.message}`);
      else if (busy.data?.length) log(`an investigation is already queued or running (${busy.data[0].id}); the rerun waits for it`);
      else {
        const title = `${original.title} — rerun with ${held.length} acquired log file${held.length === 1 ? "" : "s"}`.slice(0, 200);
        const ins = await db.from("brain_investigations").upsert({ user_id: original.user_id, request_key: k, kind: original.kind, request_json: original.request_json, title }, { onConflict: "user_id,request_key", ignoreDuplicates: true }).select("id");
        const { data: row } = await db.from("brain_investigations").select("id,status").eq("user_id", original.user_id).eq("request_key", k).maybeSingle();
        if (ins.error || !row) log(`rerun could not be queued: ${ins.error?.message ?? "no row"}`);
        else {
          state.reruns.push({ key: k, id: row.id, at: new Date().toISOString() }); state.importedSinceRerun = 0; save();
          log(`queued rerun ${row.id} (${held.length}/${expectedIds.size} expected logs held)`);
          for (;;) {
            await sleep(60_000);
            const { data: j } = await db.from("brain_investigations").select("status,stage,turns,cost_usd,outcome,error_summary").eq("id", row.id).single();
            if (!j) continue;
            if (j.status === "complete" || j.status === "failed") { log(`rerun ${row.id} ${j.status}: ${j.outcome ?? j.error_summary ?? ""} — ${j.turns} turns, $${Number(j.cost_usd).toFixed(2)}`); return; }
          }
        }
      }
    }
    if (once) return;
    await sleep(intervalMs);
  }
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
