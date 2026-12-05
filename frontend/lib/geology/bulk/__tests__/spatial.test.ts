/**
 * The bulk store's spatial index (picksNear, wellsNear) answers exactly as a scan of every located well would: same
 * wells, same distances, same order. Synthetic wells (API numbers 42-151-8xxxx and 42-415-8xxxx) on two neighbouring
 * counties, placed at random, on grid-cell edges and right at the query radius.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { bulkSources, milesBetween, type BulkPick, type StoreManifest } from "../store";

interface W { api10: string; lat: number; lng: number; layer?: { lat: number; lng: number }; tops: boolean }
let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);

const wells: W[] = [];
for (const [county, lng0] of [["151", -100.5], ["415", -100.9]] as const) {
  for (let i = 0; i < 400; i++) {
    const api10 = `42${county}8${String(i).padStart(4, "0")}`;
    // A quarter on 0.02° cell edges, the rest at random over a 0.4° square.
    const edge = i % 4 === 0;
    const lat = edge ? 32.6 + 0.02 * Math.floor(rand() * 20) : 32.6 + rand() * 0.4;
    const lng = edge ? lng0 + 0.02 * Math.floor(rand() * 20) : lng0 + rand() * 0.4;
    wells.push({ api10, lat, lng, tops: i % 7 !== 0, layer: i % 5 === 0 ? { lat: lat + 0.003, lng: lng - 0.004 } : undefined });
  }
}

const dir = mkdtempSync(path.join(os.tmpdir(), "bulk-spatial-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
for (const d of ["completions", "wellbore", "locations"]) mkdirSync(path.join(dir, d), { recursive: true });
const nd = (xs: unknown[]) => gzipSync(xs.map(x => JSON.stringify(x)).join("\n") + "\n");
const wb = (w: W) => ({
  api10: w.api10, county: w.api10.slice(2, 5), totalDepthFt: 6000, originalCompletionDate: "1985-06-01", plugDate: null, elevations: [], formations: [], plugging: null,
  source: { dataset: "TRRC Full Wellbore (dbf900)", file: "fixture.ebc", sha256: "0", asOf: "2026-11-01" }, plugged: false, leases: [],
  completions: [{ date: "1985-06-01", filedOn: "1985-06-01", fieldNo: null, leaseNo: "1", wellType: "oil", district: "7B", wellNo: "1", plugBackFt: null, elevationFt: 2000, elevationDatum: "GL",
    perforations: [], potential: null, formations: w.tops ? [{ name: "SAN ANDRES", depthFt: 3000 + Math.round(w.lat * 10) }] : [] }],
  location: { lat: w.lat, lng: w.lng, datum: "WGS84", verified: true }, plugs: [],
});
const counties: StoreManifest["counties"] = {};
for (const c of ["151", "415"]) {
  const ws = wells.filter(w => w.api10.slice(2, 5) === c);
  writeFileSync(path.join(dir, "wellbore", `${c}.ndjson.gz`), nd(ws.map(wb)));
  writeFileSync(path.join(dir, "completions", `${c}.ndjson.gz`), nd([]));
  writeFileSync(path.join(dir, "locations", `${c}.ndjson.gz`), nd(ws.filter(w => w.layer).map(w => ({ api10: w.api10, ...w.layer, datum: "NAD83", conversion: "TRRC", symnum: 4, reliab: "40", bottoms: [], source: { file: "x", sha256: "y" } }))));
  const lats = ws.flatMap(w => [w.lat, w.layer?.lat ?? w.lat]), lngs = ws.flatMap(w => [w.lng, w.layer?.lng ?? w.lng]);
  counties[c] = { completions: 0, wellbores: ws.length, locations: ws.filter(w => w.layer).length, extent: [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)] };
}
const manifest: StoreManifest = { version: 1, builtAt: "t", datasets: {}, counties, datumShift: null };
writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest));

/** A scan of every located well with a top, as picksNear did before the index. */
function scan(lat: number, lng: number, r: number) {
  const dLat = r / 69, dLng = r / (69 * Math.cos((lat * Math.PI) / 180));
  return wells.filter(w => w.tops).map(w => ({ w, at: w.layer ?? { lat: w.lat, lng: w.lng } }))
    .filter(({ at }) => Math.abs(at.lat - lat) <= dLat && Math.abs(at.lng - lng) <= dLng)
    .map(({ w, at }) => ({ api10: w.api10, lat: at.lat, lng: at.lng, d: milesBetween({ lat, lng }, at) }))
    .filter(x => x.d <= r)
    .map(x => ({ api10: x.api10, lat: x.lat, lng: x.lng, distanceMiles: Math.round(x.d * 1000) / 1000 }))
    .sort((a, b) => a.distanceMiles - b.distanceMiles || a.api10.localeCompare(b.api10));
}

describe("bulk store spatial index", () => {
  const s = bulkSources(dir, { maxCounties: 1 });
  const queries: [number, number, number][] = [];
  for (let i = 0; i < 60; i++) queries.push([32.55 + rand() * 0.5, -100.95 + rand() * 0.9, [0.25, 1, 1.5, 3, 8, 25][i % 6]]);
  // Queries whose radius lands exactly on a well.
  for (const w of wells.slice(0, 40)) queries.push([w.lat + 0.01, w.lng - 0.01, milesBetween({ lat: w.lat + 0.01, lng: w.lng - 0.01 }, w.layer ?? w)]);

  it("wellsNear returns exactly the wells a scan finds, by distance then API", async () => {
    for (const [lat, lng, r] of queries) expect(await s.wellsNear!(lat, lng, r)).toEqual(scan(lat, lng, r));
  });

  it("picksNear covers the same wells, placed by the best location source", async () => {
    for (const [lat, lng, r] of queries.slice(0, 30)) {
      const picks = (await s.picksNear(lat, lng, r, "San Andres")) as BulkPick[];
      const want = scan(lat, lng, r);
      expect([...new Set(picks.map(p => p.api10))].sort()).toEqual(want.map(w => w.api10).sort());
      for (const p of picks) { const w = want.find(x => x.api10 === p.api10)!; expect([p.lat, p.lng]).toEqual([w.lat, w.lng]); }
    }
  });

  it("keeps answering the same once the county files have been let go", async () => {
    const [lat, lng, r] = [32.8, -100.5, 12];
    const first = await s.wellsNear!(lat, lng, r);
    await s.completions("4241580001"); await s.completions("4215180001");
    expect(await s.wellsNear!(lat, lng, r)).toEqual(first);
    expect(first.length).toBeGreaterThan(50);
  });
});
