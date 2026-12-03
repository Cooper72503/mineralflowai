/**
 * A small on-disk bulk store for stage-0 tests. Every well, field and operator here is synthetic (API numbers in the
 * 42-151-9xxxx and 42-165-9xxxx ranges, fields "FIELD X …"); the one real TRRC field name is a Gaines County field the
 * published residual-oil-zone study names, used only to exercise that generator.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import type { StoreManifest } from "../../../geology/bulk/store";
import type { BulkField, BulkFieldProduction } from "../../../geology/bulk/fields";
import type { StoreRef } from "../area";

export const ORIGIN = { lat: 32.7, lng: -100.3 };
const LAT_MI = 1 / 69.05, LNG_MI = 1 / (69.17 * Math.cos((ORIGIN.lat * Math.PI) / 180));
/** A point `east` and `north` miles from the origin. */
export const at = (east: number, north: number) => ({ lat: ORIGIN.lat + north * LAT_MI, lng: ORIGIN.lng + east * LNG_MI });

export interface FixtureWell {
  api10: string; east: number; north: number; plugged?: boolean; td: number;
  tops: [string, number][];
  /** Perforated intervals of an oil completion in the Full Wellbore file. */
  perfs?: [number, number][];
  /** A W-2 packet: field of record and its potential test. */
  packet?: { fieldNo: string; fieldName: string; oilBopd: number; perfs: [number, number][] };
  /** Tops filed without any completion segment (a wellbore never completed). */
  bareTops?: boolean;
}

const fw = (w: FixtureWell, county: string) => {
  const loc = at(w.east, w.north);
  const formations = w.tops.map(([name, depthFt]) => ({ name, depthFt, date: "1985-06-01" }));
  return {
    api10: w.api10, county, totalDepthFt: w.td, originalCompletionDate: "1985-06-01", plugDate: w.plugged ? "2010-03-01" : null,
    elevations: [], formations: w.bareTops ? formations : [], plugging: w.plugged ? { date: "2010-03-01", depthsFt: [] } : null,
    source: { dataset: "TRRC Full Wellbore (dbf900)", file: "fixture.ebc", sha256: "0", asOf: "2026-11-01" },
    plugged: !!w.plugged, leases: [{ district: "7B", leaseNo: "1", wellNo: "1", type: "oil" }],
    completions: w.bareTops ? [] : [{ date: "1985-06-01", filedOn: "1985-06-01", fieldNo: null, leaseNo: "1", wellType: "oil", district: "7B", wellNo: "1", plugBackFt: null, elevationFt: 2000, elevationDatum: "GL",
      perforations: (w.perfs ?? []).map(([fromFt, toFt]) => ({ fromFt, toFt })), potential: null, formations: w.tops.map(([name, depthFt]) => ({ name, depthFt })) }],
    location: { lat: loc.lat, lng: loc.lng, datum: "WGS84", verified: true }, plugs: [],
  };
};
const packet = (w: FixtureWell, county: string, i: number) => {
  const p = w.packet!, loc = at(w.east, w.north);
  return {
    status: "Approved", trackingNo: String(1000 + i), packetId: String(5000 + i), submittedOn: "2023-01-10", approvedOn: "2023-02-01",
    api10: w.api10, district: "7B", county, fieldNo: p.fieldNo, fieldName: p.fieldName, leaseNo: "1", wellNo: "1",
    purpose: "New Well", wellboreProfile: "vertical", spudOn: "2022-11-01", completedOn: "2023-01-05", form: "W-2", elevationFt: 2000, elevationDatum: "GL",
    mdFt: w.td, tvdFt: w.td, problems: [], lat: loc.lat, lng: loc.lng, latLongDatum: "NAD83",
    formations: w.tops.map(([name, d], row) => ({ row, name, tvdFt: d, mdFt: d, encountered: true, remark: "", isolated: null })),
    perforations: p.perfs.map(([fromFt, toFt], row) => ({ row, fromFt, toFt, bottomHole: null, lateral: null, openHole: false })),
    potentialTest: { form: "W-2", testedOn: "2023-01-04", hours: 24, method: "Pumping", choke: null, oilBopd: p.oilBopd, gasMcfd: 10, waterBwpd: 40, gravityApi: 40, duringTest: null, flowingTubingPsi: null, casingPsi: null },
    source: { file: "fixture.dat", sha256: "0" },
  };
};

const field = (o: Partial<BulkFieldProduction> & Pick<BulkFieldProduction, "fieldNo" | "fieldName" | "district" | "county" | "cumulativeOilBbl">, oil: number, producing: number): BulkFieldProduction => ({
  discoveryDate: "1950-01-01", depthFt: 5400, cumulativeGasMcf: null, asOf: "2025", annual: [{ year: 2025, oilBbl: oil, gasMcf: null }],
  source: { dataset: "TRRC Oil Annual Report Field Tables (olf334)", file: "olf334.fixture", sha256: "0" },
  year: 2025, multiCounty: false, gravityApi: 40, totalWells: producing + 10, producingWells: producing, remarks: [], ...o,
});

/** Strawn producers on a 0.3-mile grid around the origin; subjects inside and east of it; Canyon producers ringing an empty centre (infill). */
export function fixtureWells(): { fisher: FixtureWell[]; gaines: FixtureWell[] } {
  const fisher: FixtureWell[] = [];
  let n = 0;
  const api = () => `42151${String(90000 + n++).padStart(5, "0")}`;
  for (const e of [-0.3, 0, 0.3]) for (const s of [-0.3, 0, 0.3]) {
    if (e === 0 && s === 0) continue;
    fisher.push({ api10: api(), east: e, north: s, td: 5600, tops: [["STRAWN", 5400]], perfs: [[5500, 5520]] });
  }
  // One producer filed a W-2 packet with a potential test in a field named for the Strawn.
  fisher[0].packet = { fieldNo: "99990001", fieldName: "FIELD X (STRAWN)", oilBopd: 25, perfs: [[5500, 5520]] };
  fisher.push(
    { api10: "4215199001", east: 0.05, north: 0.05, td: 6300, tops: [["STRAWN", 5400], ["ELLENBURGER", 6200]], perfs: [[6210, 6230]] },                // bypassed pay (open, completed below)
    { api10: "4215199002", east: -0.1, north: 0.1, td: 6300, plugged: true, tops: [["STRAWN", 5400], ["ELLENBURGER", 6200]], perfs: [[6210, 6230]] }, // plugged redevelopment
    { api10: "4215199003", east: 0.1, north: -0.1, td: 5600, tops: [["STRAWN", 5400]], bareTops: true },                                              // untested formation
    { api10: "4215199004", east: 1.3, north: 0, td: 6300, tops: [["STRAWN", 5400], ["ELLENBURGER", 6200]], perfs: [[6210, 6230]] },                   // extension: 1 mi east of the grid
    { api10: "4215199005", east: 0, north: 3.5, td: 7000, plugged: true, tops: [["ELLENBURGER", 6200]], perfs: [[3000, 3010]] },                     // Ellenburger produced nowhere: no candidate
  );
  // Canyon producers 0.25 mi apart around the edge of a 1.5-mile square centred 6 mi north: the centre is an infill gap.
  for (let i = 0; i <= 6; i++) for (const [e, s] of [[i * 0.25, 0], [i * 0.25, 1.5], [0, i * 0.25], [1.5, i * 0.25]] as const) {
    const east = -0.75 + e, north = 5.25 + s;
    if (fisher.some(w => Math.abs(w.east - east) < 1e-9 && Math.abs(w.north - north) < 1e-9)) continue;
    fisher.push({ api10: api(), east, north, td: 4800, tops: [["CANYON", 4600]], perfs: [[4620, 4640]] });
  }
  const gaines: FixtureWell[] = [];
  return { fisher, gaines };
}

export function buildFixtureStore(): StoreRef {
  const dir = mkdtempSync(path.join(os.tmpdir(), "discovery-fixture-"));
  for (const d of ["wellbore", "completions", "locations", "fields", "index"]) mkdirSync(path.join(dir, d), { recursive: true });
  const nd = (rows: unknown[]) => gzipSync(rows.map(r => JSON.stringify(r)).join("\n") + "\n");
  const { fisher } = fixtureWells();
  writeFileSync(path.join(dir, "wellbore", "151.ndjson.gz"), nd(fisher.map(w => fw(w, "151"))));
  writeFileSync(path.join(dir, "completions", "151.ndjson.gz"), nd(fisher.filter(w => w.packet).map((w, i) => packet(w, "151", i))));
  writeFileSync(path.join(dir, "locations", "151.ndjson.gz"), nd([]));
  const names: BulkField[] = [
    { district: "7B", number: "99990001", county: "151", multiCounty: false, classification: "O", name: "FIELD X (STRAWN)" },
    { district: "7B", number: "99990002", county: "151", multiCounty: false, classification: "O", name: "FIELD Y (CANYON)" },
    { district: "8A", number: "46379500", county: "165", multiCounty: false, classification: "O", name: "JENKINS (SAN ANDRES)" },
    { district: "8A", number: "99990003", county: "165", multiCounty: false, classification: "O", name: "FIELD Z (SAN ANDRES)" },
  ];
  const production: BulkFieldProduction[] = [
    // Large and mature (report-year oil 0.4% of cumulative) and marginal (1.4 bbl/d per producing well).
    field({ fieldNo: "99990001", fieldName: "FIELD X (STRAWN)", district: "7B", county: "FISHER", cumulativeOilBbl: 5_000_000 }, 20_000, 40),
    // Small and productive: neither.
    field({ fieldNo: "99990002", fieldName: "FIELD Y (CANYON)", district: "7B", county: "FISHER", cumulativeOilBbl: 400_000 }, 200_000, 10),
  ];
  writeFileSync(path.join(dir, "fields", "fields.json.gz"), gzipSync(JSON.stringify(names)));
  writeFileSync(path.join(dir, "fields", "production.json.gz"), gzipSync(JSON.stringify(production)));
  writeFileSync(path.join(dir, "index", "fields.json.gz"), gzipSync(JSON.stringify({ "99990001": { name: "FIELD X (STRAWN)", district: "7B", counties: { "151": 1 } } })));
  const lats = fisher.map(w => at(w.east, w.north).lat), lngs = fisher.map(w => at(w.east, w.north).lng);
  const info = (name: string) => ({ name, files: "fixture", sha256: "0", asOf: "2026-11-01", coverage: "fixture", rows: 1 });
  const manifest: StoreManifest = {
    version: 1, builtAt: "2026-12-01T00:00:00Z", datumShift: null,
    datasets: { wellbore: info("TRRC Full Wellbore (dbf900)"), completions: info("TRRC completion packets"), locations: info("TRRC well layer"), fieldNames: info("TRRC field names"), fieldProduction: info("TRRC Oil Annual Report Field Tables") },
    counties: {
      "151": { completions: 1, wellbores: fisher.length, locations: 0, extent: [Math.min(...lngs) - 0.05, Math.min(...lats) - 0.05, Math.max(...lngs) + 0.05, Math.max(...lats) + 0.05] },
      "165": { completions: 0, wellbores: 0, locations: 0, extent: [-103.06, 32.52, -102.21, 33.0] },
    },
  };
  writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest));
  return { dir, manifest };
}
