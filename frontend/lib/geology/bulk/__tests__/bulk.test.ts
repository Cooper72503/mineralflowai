import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { parsePacketData, latestPerTracking } from "../../discovery/trrc-bulk-completions";
import { parseWellbore, zoned, fwDate } from "../full-wellbore";
import { parseFieldNames, parseOilFieldTable } from "../fields";
import { bulkSources, leaseKey, type BulkPick, type StoreManifest } from "../store";
import { fitDatumShift, nad27ToNad83 } from "../../regional/datum-shift";
import { Ledger } from "../../../brain/ledger";
import { runTool, type BrainAdapters, type ToolContext } from "../../../brain/tools";

/** A fixed-width line with values placed at 1-based positions. */
function fixed(id: string, fields: [number, string][]): string {
  const a = Array(250).fill(" ");
  a.splice(0, 2, ...id);
  for (const [pos, v] of fields) for (let i = 0; i < v.length; i++) a[pos - 1 + i] = v[i];
  return a.join("").trimEnd();
}

// Synthetic packet (no real lease, operator or survey names): W-2 with a remark that breaks over two lines.
const w2 = ["W-2", "9001", "8001", "7001", "03/15/2021", "24", "4", "", "", "", "120.0", "60", "", "300", "120.0", "60", "", "300", "38.5", "N", "", "", "", "OPERATOR X", "3", "320.0", "01/02/2021", "02/03/2021", "", "", "", "", "", "LEASE X", "3250", "1", "N", "", "5600", "5590", "5550", "N"].join("{");
const packet = [
  "9001{W-2,L-1{Plat(1)", "",
  ["PACKET", "9001", "8001", "02/10/2021", "03/20/2021", "123456", "16500001", "999999", "12345", "1", "1", "1", "1", ...Array(8).fill(""), "02/03/2021", "", "", "", "66373750", "LEASE X", "8A", "165", "FIELD X (SAN ANDRES)", "SURVEY X", "", "2", "TOWN", "", "", "32.7", "-102.7", "6", "", "3", "320.0", "3", "0.0", "2", "", "2", ...Array(7).fill(""), "01/05/2021"].join("{"),
  w2.replace("{{OPERATOR X{", "{LINE ONE OF A\nREMARK{OPERATOR X{"),
  "W-2 Production Interval Data{9001{8001{7001{1{5420{5480{1{{N",
  "W-2 Production Interval Data{9001{8001{7001{2{5500{5530{1{{N",
  "W-2 Formation Data{9001{8001{7001{1{SAN ANDRES - HIGH FLOWS{5400.0{{Y{{N",
  "W-2 Formation Data{9001{8001{7001{2{GLORIETA{{{N{BELOW TVD{N",
].join("\n");

describe("TRRC daily completion packets", () => {
  it("reads perforations, the potential test, depths and rejoins broken remark lines", () => {
    const c = parsePacketData(packet, "Approved")!;
    expect(c.problems).toEqual([]);
    expect(c).toMatchObject({ api10: "4216500001", district: "8A", county: "165", fieldNo: "66373750", form: "W-2", elevationFt: 3250, elevationDatum: "GL", mdFt: 5600, tvdFt: 5590, plugBackFt: 5550, leaseAcres: 320, producingWellsOnLease: 3, workCompletedOn: "2021-02-03", lat: 32.7, lng: -102.7, latLongDatum: "NAD83" });
    expect(c.perforations).toEqual([{ row: 1, fromFt: 5420, toFt: 5480, bottomHole: "vertical", lateral: null, openHole: false }, { row: 2, fromFt: 5500, toFt: 5530, bottomHole: "vertical", lateral: null, openHole: false }]);
    expect(c.potentialTest).toMatchObject({ form: "W-2", testedOn: "2021-03-15", hours: 24, method: "pumping", oilBopd: 120, gasMcfd: 60, waterBwpd: 300, gravityApi: 38.5 });
    expect(c.formations.map(f => [f.name, f.tvdFt])).toEqual([["SAN ANDRES - HIGH FLOWS", 5400], ["GLORIETA", null]]);
    const sub = { ...c, status: "Submitted" as const, packetId: "8000" };
    expect(latestPerTracking([sub, c])).toEqual([c]);
  });
});

describe("TRRC Full Wellbore", () => {
  const lines = [
    fixed("01", [[3, "16500001"], [21, "19580412"], [29, "05650"], [91, "Y"]]),
    fixed("02", [[3, "O"], [4, "11"], [6, "12345"], [11, "    7 "]]),
    fixed("03", [[3, "00000001"], [11, "19580601"], [32, "19580501"], [40, "19580412"], [56, "05600"], [86, "3251"], [90, "DF"]]),
    fixed("07", [[3, "001"], [6, "05410"], [11, "05470"]]),
    fixed("09", [[3, "001"], [6, "SAN ANDRES"], [38, "05380"]]),
    fixed("09", [[3, "002"], [6, "GLORIETA"], [38, "06620"]]),
    fixed("13", [[3, "165"], [133, "032712345B"], [143, "102712345E"], [178, "Y"]]),
    fixed("14", [[3, "19790102"], [11, "19781215"], [19, "05650"]]),
    fixed("16", [[3, "001"], [6, "00025"], [11, "05300"], [16, "05400"], [21, "00000"]]),
  ];
  it("reads root, filings, perforations, formations, location and plugging by position", () => {
    const w = parseWellbore(lines, { dataset: "TRRC Full Wellbore (dbf900)", file: "f", sha256: "s", asOf: "a" })!;
    expect(w).toMatchObject({ api10: "4216500001", county: "165", totalDepthFt: 5650, originalCompletionDate: "1958-04-12", plugged: true, plugDate: "1978-12-15", leases: [{ district: "8A", leaseNo: "12345", wellNo: "7", type: "oil" }] });
    expect(w.completions[0]).toMatchObject({ date: "1958-04-12", filedOn: "1958-06-01", plugBackFt: 5600, elevationFt: 3251, elevationDatum: "DF", perforations: [{ fromFt: 5410, toFt: 5470 }] });
    expect(w.formations).toEqual([{ name: "SAN ANDRES", depthFt: 5380, date: "1958-04-12" }, { name: "GLORIETA", depthFt: 6620, date: "1958-04-12" }]);
    expect(w.location).toEqual({ lat: 32.7123452, lng: -102.7123455, datum: "WGS84", verified: true });
    expect(w.plugs).toEqual([{ number: 1, topFt: 5300, bottomFt: 5400, sacks: 25 }]);
    expect(w.plugging).toEqual({ date: "1978-12-15", depthsFt: [5300] });
  });
  it("decodes overpunched numbers and partial dates", () => {
    expect([zoned("032700000{", 7), zoned("123J", 1), zoned("", 2)]).toEqual([32.7, -123.1, null]);
    expect([fwDate("19580000"), fwDate("19580400"), fwDate("00000000")]).toEqual(["1958", "1958-04", null]);
  });
});

describe("TRRC field files", () => {
  const names = parseFieldNames(["08A12345678165 OIL  FIELD X (SAN ANDRES)              00000000", "08A12345679165 GAS  FIELD X (DEVONIAN)                00000000"].join("\n"));
  it("reads field names and joins the oil annual table by district and name", () => {
    expect(names[0]).toEqual({ district: "8A", number: "12345678", county: "165", multiCounty: false, classification: "OIL", name: "FIELD X (SAN ANDRES)" });
    const p = parseOilFieldTable("2025}8A}FIELD X (SAN ANDRES)}GAINES}}4-6-1957}5450}32.7}48}19}0}915}6,034,606}}}}}}}}", names, { file: "olf", sha256: "h" });
    expect(p[0]).toMatchObject({ fieldNo: "12345678", district: "8A", discoveryDate: "1957-04-06", depthFt: 5450, cumulativeOilBbl: 6034606, gravityApi: 32.7, producingWells: 19, annual: [{ year: 2025, oilBbl: 915, gasMcf: 0, wells: 19 }] });
  });
});

describe("bulk store reader", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "bulk-store-"));
  for (const d of ["completions", "wellbore", "locations", "fields", "index/leases"]) mkdirSync(path.join(dir, d), { recursive: true });
  const c = { ...parsePacketData(packet, "Approved")!, source: { file: "01-01-2021.zip", sha256: "abc" } };
  const w = parseWellbore([fixed("01", [[3, "16500002"], [21, "19580412"], [29, "05650"]]), fixed("02", [[3, "O"], [4, "11"], [6, "12345"]]), fixed("03", [[11, "19580601"], [40, "19580412"], [86, "3251"], [90, "GL"]]), fixed("09", [[3, "001"], [6, "SAN ANDRES"], [38, "05380"]])], { dataset: "TRRC Full Wellbore (dbf900)", file: "f", sha256: "s", asOf: "a" })!;
  const nd = (xs: unknown[]) => gzipSync(xs.map(x => JSON.stringify(x)).join("\n"));
  writeFileSync(path.join(dir, "completions/165.ndjson.gz"), nd([c]));
  writeFileSync(path.join(dir, "wellbore/165.ndjson.gz"), nd([w]));
  writeFileSync(path.join(dir, "locations/165.ndjson.gz"), nd([{ api10: "4216500002", lat: 32.71, lng: -102.71, datum: "NAD83", conversion: "TRRC", symnum: 4, reliab: "40", bottoms: [], source: { file: "well165.zip", sha256: "x" } }]));
  writeFileSync(path.join(dir, "fields/fields.json.gz"), gzipSync(JSON.stringify([{ district: "8A", number: "12345678", county: "165", multiCounty: false, classification: "OIL", name: "FIELD X (SAN ANDRES)" }, { district: "8A", number: "22345678", county: "165", multiCounty: false, classification: "OIL", name: "XFIELD Y" }])));
  writeFileSync(path.join(dir, "fields/production.json.gz"), gzipSync(JSON.stringify(parseOilFieldTable("2025}8A}FIELD X (SAN ANDRES)}GAINES}}4-6-1957}5450}32.7}48}19}0}915}6,034,606}", [{ district: "8A", number: "12345678", county: "165", multiCounty: false, classification: "OIL", name: "FIELD X (SAN ANDRES)" }], { file: "olf", sha256: "h" }))));
  writeFileSync(path.join(dir, "index/leases/45.json.gz"), gzipSync(JSON.stringify({ "8A-12345": ["4216500001", "4216500002"] })));
  const manifest: StoreManifest = { version: 1, builtAt: "t", datasets: { completions: { name: "C", files: "x", sha256: "y", asOf: "2021-03-20", coverage: "test", rows: 1 } }, counties: { "165": { completions: 1, wellbores: 1, locations: 1, extent: [-102.8, 32.6, -102.6, 32.8] } }, datumShift: null };
  writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest));
  const s = bulkSources(dir, { maxCounties: 2 });

  it("serves packets, wellbores, leases and fields", async () => {
    expect((await s.completions("4216500001"))[0].perforations).toHaveLength(2);
    expect(await s.completions("4216599999")).toEqual([]);
    expect((await s.wellbore("4216500002"))?.source.dataset).toBe("TRRC Full Wellbore (dbf900)");
    expect(await s.leaseWells("8A", "012345")).toEqual(["4216500001", "4216500002"]);
    expect(leaseKey("08A", "00123")).toBe("8A-123");
    expect((await s.fieldProduction({ number: "12345678" }))?.cumulativeOilBbl).toBe(6034606);
    expect((await s.fieldProduction({ name: "field x (san andres)" }))?.fieldNo).toBe("12345678");
    expect((await s.searchFields("FIELD X")).map(f => f.number)).toEqual(["12345678"]);
    expect(s.coverage().datasets[0]).toMatchObject({ asOf: "2021-03-20", rows: 1 });
    expect(s.loaded().length).toBeLessThanOrEqual(2);
  });

  it("returns normalised picks near a point from both datasets, located by the best source", async () => {
    const p = (await s.picksNear(32.7, -102.7, 2, "San Andres")) as BulkPick[];
    expect(p.map(x => [x.api10, x.dataset, x.tvdFt, x.subseaFt])).toEqual([["4216500001", "completions", 5400, -2150], ["4216500002", "wellbore", 5380, 3251 - 5380]]);
    expect(await s.location("4216500001")).toMatchObject({ lat: 32.7, lng: -102.7 });
  });

  describe("Brain tools on the bulk store", () => {
    const ctx = () => ({ ledger: new Ledger(() => "2026-12-01T00:00:00Z"), adapters: { wellIndex: async () => [], surveyCell: async () => null, leaseProduction: async () => null, usgsIndex: async () => null, trrcLogIndex: async () => new Map(), begAllowed: false, bulk: s,
      completions: async () => { throw Error("the live completions query must not run when bulk has the well"); } } as unknown as BrainAdapters, question: "q", wells: new Map(), cache: {} }) as ToolContext;
    const run = async (c: ToolContext, tool: string, input: unknown) => { const r = await runTool(tool, input, c); if (r.isError) throw Error(r.content); return JSON.parse(r.content); };

    it("get_completion_records serves bulk packets in the W-2 evidence shape without querying TRRC", async () => {
      const c = ctx();
      const r = await run(c, "get_completion_records", { api10: "4216500001" });
      expect(r.filings).toHaveLength(1);
      expect(r.filings[0]).toMatchObject({ packetId: "9001", bulkPacketId: "8001", formType: "W-2", fieldNumber: "66373750", elevation: { ft: 3250, datum: "GL" }, totalDepthTvdFt: 5590, plugBackTvdFt: 5550, potentialTest: { oilBopd: 120, gasMcfd: 60, waterBwpd: 300, gor: 500 } });
      expect(r.filings[0].formationTops.map((t: { formation: string; tvdFt: number | null; encountered: boolean | null }) => [t.formation, t.tvdFt, t.encountered])).toEqual([["SAN ANDRES - HIGH FLOWS", 5400, true], ["GLORIETA", null, false]]);
      expect(r.filings[0].perforations.map((p: { fromFt: number; toFt: number }) => [p.fromFt, p.toFt])).toEqual([[5420, 5480], [5500, 5530]]);
      const e = c.ledger.evidence.get(r.filings[0].evidence)!;
      expect(e.source.sha256).toBe("abc");
      expect(e.units["potentialTest.oilBopd"]).toBe("bbl/day");
    });

    it("falls back to the live query only when bulk has no packet", async () => {
      const c = ctx();
      await expect(runTool("get_completion_records", { api10: "4216500002" }, c).then(r => r.content)).resolves.toMatch(/live completions query must not run/);
    });

    it("find_fields uses the bulk field file and find_lease_wells reports the latest filing by date", async () => {
      const f = await run(ctx(), "find_fields", { name_contains: "FIELD X", county: "" });
      expect(f.fields.map((x: { number: string }) => x.number)).toEqual(["12345678"]);
      const l = await run(ctx(), "find_lease_wells", { district: "8A", lease: "12345" });
      expect(l.total).toBe(2);
      expect(l.wells.find((w: { api10: string }) => w.api10 === "4216500002").latestFiling).toEqual({ completedOn: "1958-04-12", filedOn: "1958-06-01" });
    });
  });
});

describe("NAD27 → NAD83 fit", () => {
  it("recovers a smooth shift and refuses points outside the fitted extent", () => {
    const shift = (x: number, y: number): [number, number] => [x - 0.00045 + 0.00002 * (x + 102), y + 0.0001 + 0.00001 * (y - 32)];
    const pairs: [number, number, number, number][] = [];
    for (let i = 0; i < 400; i++) { const x = -104 + (i % 20) * 0.2, y = 30 + Math.floor(i / 20) * 0.2; const [a, b] = shift(x, y); pairs.push([x, y, a, b]); }
    const fit = fitDatumShift(pairs, { source: "synthetic", degree: 2 });
    expect(fit.residualM.max).toBeLessThan(0.01);
    const [x, y] = nad27ToNad83(fit, -102.5, 31.5)!;
    expect(Math.abs(x - shift(-102.5, 31.5)[0]) + Math.abs(y - shift(-102.5, 31.5)[1])).toBeLessThan(1e-7);
    expect(nad27ToNad83(fit, -110, 31.5)).toBeNull();
  });
});
