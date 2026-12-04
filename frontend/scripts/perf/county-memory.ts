/**
 * Heap held by the bulk store's parsed county files, and the time and heap of deriving every well's reconciled picks
 * (the surface control a formation profile needs), per county.
 *   node --expose-gc --import tsx scripts/perf/county-memory.ts <store dir> <county> [<county> …]
 */
import { bulkSources } from "../../lib/geology/bulk/store";
import { wellPicks } from "../../lib/intelligence/formation/picks";
const [dir, ...counties] = process.argv.slice(2);
const g = () => { (globalThis as { gc?: () => void }).gc?.(); (globalThis as { gc?: () => void }).gc?.(); return process.memoryUsage().heapUsed; };
const store = bulkSources(dir, { maxCounties: 1000 });
async function main() {
  const rows: Record<string, unknown>[] = [];
  for (const c of counties) {
    const h0 = g(), t0 = performance.now();
    // Loads the three parts of the county (the store's own parse).
    const apis = new Set<string>();
    await store.picksNear(...center(c), 0.001);
    const t1 = performance.now(), h1 = g();
    for (const k of ["completions", "wellbore", "locations"]) void k;
    // Every API of the county, via its files.
    const { readFileSync } = await import("node:fs"); const { gunzipSync } = await import("node:zlib");
    for (const kind of ["completions", "wellbore", "locations"]) for (const line of gunzipSync(readFileSync(`${dir}/${kind}/${c}.ndjson.gz`)).toString("utf8").split("\n")) if (line) apis.add(line.slice(line.indexOf('"api10":"') + 9, line.indexOf('"api10":"') + 19));
    const t2 = performance.now();
    const picks = []; let n = 0, ctl = 0;
    for (const a of apis) { const p = await wellPicks(store, a); n += p.picks.length; ctl += p.picks.filter(x => x.control).length; picks.push(p); }
    const t3 = performance.now(), h3 = g();
    rows.push({ county: c, wells: apis.size, rawHeapMB: Math.round((h1 - h0) / 2 ** 20), parseMs: Math.round(t1 - t0), picks: n, controls: ctl, reconcileMs: Math.round(t3 - t2), picksHeapMB: Math.round((h3 - h1) / 2 ** 20) });
    console.log(JSON.stringify(rows.at(-1)));
  }
}
function center(c: string): [number, number] { const e = store.manifest.counties[c].extent!; return [(e[1] + e[3]) / 2, (e[0] + e[2]) / 2]; }
main();
