/** A small synthetic TRRC bulk store for the profile and tool tests (not a test file itself). No disk, no network. */
import type { BulkStore, StoreManifest, WellLocation } from "../../../geology/bulk/store";
import type { BulkCompletion, BulkFormationTop } from "../../../geology/discovery/trrc-bulk-completions";
import { milesBetween } from "../../../geology/bulk/store";
import { MI_PER_DEG_LAT, type UncertaintyTable } from "../surface";

export const LAT0 = 32.0, LNG0 = -102.0;
const miLng = MI_PER_DEG_LAT * Math.cos((LAT0 * Math.PI) / 180);
export const FIELD = { number: "85279200", name: "SPRABERRY (TREND AREA)" };

export interface FakeWell {
  api10: string; x: number; y: number; elevationFt?: number | null; tdFt: number; tops: [string, number][];
  perfs?: [number, number][]; oilBopd?: number | null; profile?: string; lease?: string;
}

let n = 0;
const top = (name: string, tvdFt: number): BulkFormationTop => ({ row: ++n, name, tvdFt, mdFt: null, encountered: true, remark: "", isolated: null });

export function packetOf(w: FakeWell): BulkCompletion {
  return {
    status: "Approved", trackingNo: `T${w.api10}`, packetId: `P${w.api10}`, submittedOn: "2022-01-01", approvedOn: "2022-02-01", api10: w.api10, district: "08", county: w.api10.slice(2, 5),
    fieldNo: FIELD.number, fieldName: FIELD.name, leaseNo: w.lease ?? "1", wellNo: "1", purpose: null, wellboreProfile: w.profile ?? "vertical", spudOn: "2021-10-01", completedOn: "2021-12-01",
    form: "W-2", elevationFt: w.elevationFt === undefined ? 2800 : w.elevationFt, elevationDatum: "GL", mdFt: w.tdFt, tvdFt: w.tdFt, formations: w.tops.map(([name, d]) => top(name, d)), problems: [],
    perforations: (w.perfs ?? []).map(([fromFt, toFt], i) => ({ row: i + 1, fromFt, toFt, bottomHole: null, lateral: null, openHole: null })),
    potentialTest: w.oilBopd ? { form: "W-2", testedOn: "2021-12-15", hours: 24, method: "pumping", choke: null, oilBopd: w.oilBopd, gasMcfd: 60, waterBwpd: 200, gravityApi: 38, duringTest: null, flowingTubingPsi: null, casingPsi: null } : null,
  };
}

export const where = (w: FakeWell) => ({ lat: LAT0 + w.y / MI_PER_DEG_LAT, lng: LNG0 + w.x / miLng });

/** The store over a list of wells (positions in miles east/north of LAT0, LNG0). */
export function fakeStore(wells: FakeWell[], o: { leases?: Record<string, string[]>; fields?: { name: string; number: string }[] } = {}): BulkStore {
  const by = new Map(wells.map(w => [w.api10, w]));
  const manifest: StoreManifest = {
    version: 1, builtAt: "2026-12-01T00:00:00Z", counties: {}, datumShift: null,
    datasets: {
      completions: { name: "TRRC completion packets (test)", files: "test", sha256: "0", asOf: "2026-11-29", coverage: "test", rows: wells.length },
      wellbore: { name: "TRRC Full Wellbore (test)", files: "dbf900", sha256: "0", asOf: "2026-11-24", coverage: "test", rows: 0 },
      fieldProduction: { name: "TRRC field tables (test)", files: "olf334", sha256: "0", asOf: "2025-12-31", coverage: "test", rows: 1 },
    },
  };
  const loc = (w: FakeWell): WellLocation => ({ api10: w.api10, ...where(w), datum: "NAD83", conversion: "test", symnum: null, reliab: null, bottoms: [], source: { file: "test.zip", sha256: "0" } });
  const store = {
    manifest, dir: "/nonexistent-bulk-store",
    completions: async (api10: string) => (by.has(api10) ? [packetOf(by.get(api10)!)] : []),
    wellbore: async () => null, wellboreRecord: async () => null,
    locationRecord: async (api10: string) => (by.has(api10) ? loc(by.get(api10)!) : null),
    location: async (api10: string) => (by.has(api10) ? { ...where(by.get(api10)!), source: "test" } : null),
    picksNear: async (lat: number, lng: number, r: number) => wells.flatMap(w => {
      const p = where(w), d = milesBetween({ lat, lng }, p);
      return d <= r ? w.tops.map(([name, depthFt]) => ({ api10: w.api10, ...p, distanceMiles: d, name, depthFt, dataset: "completions" })) : [];
    }),
    leaseWells: async (district: string, lease: string) => o.leases?.[`${district}-${lease}`] ?? [],
    fieldIndex: async (no: string) => (no === FIELD.number ? { name: FIELD.name, district: "08", counties: { "329": wells.length } } : null),
    fieldProduction: async (f: { number?: string }) => (f.number === FIELD.number
      ? { fieldNo: FIELD.number, fieldName: FIELD.name, district: "08", discoveryDate: null, depthFt: null, cumulativeOilBbl: 1_000_000, cumulativeGasMcf: null, asOf: "2025-12-31", annual: [{ year: 2025, oilBbl: 50_000, gasMcf: null }], source: { dataset: "test", file: "olf334", sha256: "0" } }
      : null),
    searchFields: async (name: string) => (o.fields ?? [FIELD]).filter(f => f.name.includes(name.toUpperCase())),
    coverage: () => ({ datasets: [] }), loaded: () => [],
  };
  return store as unknown as BulkStore;
}

/** An uncertainty table with statewide cells only (n = 100). */
export function tableOf(cells: Record<string, [number, number]>): UncertaintyTable {
  return {
    version: 1, builtAt: "2026-12-03T00:00:00Z", method: "test block CV", surfaceMethod: "test", blockMiles: 3, bands: [1, 2, 4, 8], minN: 20, store: { builtAt: "t", datasets: [] }, counties: {},
    formations: Object.fromEntries(Object.entries(cells).map(([f, [p50, p90]]) => [f, { state: { all: [100, p50, p90, 0], bands: [null, null, null, null, null] } }])),
  };
}

/** Offsets on two rings: ten at 1 mi (offsets and controls), eight at 4 mi (controls only). Flat tops, 2,800 ft GL. */
export function offsetWells(): FakeWell[] {
  const ring = (count: number, r: number, base: number) => Array.from({ length: count }, (_, k): FakeWell => ({
    api10: `42329${String(base + k).padStart(5, "0")}`, x: r * Math.cos((2 * Math.PI * k) / count + 0.2), y: r * Math.sin((2 * Math.PI * k) / count + 0.2), tdFt: 9500,
    tops: [["SPRABERRY", 7000], ["DEAN", 8000], ["WOLFCAMP", 9000]], perfs: [[7100, 7300], [8100, 8200]], oilBopd: 50,
  }));
  return [...ring(10, 1, 100), ...ring(8, 4, 200)];
}
