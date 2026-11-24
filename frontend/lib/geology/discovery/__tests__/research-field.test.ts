import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { researchField, type Adapters, type FieldWell } from "../research-field";
import { parseW2 } from "../w2";
import { parseUsgsIndex } from "../usgs-logs";
import { reservoirById } from "../../reservoirs";

const fixture = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8");
const odc = reservoirById("odc-san-andres")!;
const wells: FieldWell[] = [
  { api10: "4216533004", lat: 32.79, lng: -102.79, status: "shut_in", field: "O D C (SAN ANDRES)", lease: "60509", district: "8A" },
  { api10: "4216510001", lat: 32.80, lng: -102.80, status: "plugged", field: "ODC (SAN ANDRES)", lease: "60509", district: "8A" },
  { api10: "4216510001", lat: 32.80, lng: -102.80, status: "plugged", field: "ODC (SAN ANDRES)", lease: "14995", district: "8A" }, // the same well on its pre-unit lease
  { api10: "4216520002", lat: 32.81, lng: -102.81, status: "producing", field: "O D C (DEVONIAN)", lease: "99999", district: "8A" },
];
const w2 = parseW2(fixture("w2-188957.txt"));
const adapters = (over: Partial<Adapters> = {}): Adapters => ({
  surveyCell: async lat => (lat < 32.8 ? { survey: "WT RR CO", block: "G", section: "272" } : { survey: "WT RR CO", block: "G", section: "277" }),
  completions: async api10 => api10 === "4216533004"
    ? { api10, status: "found", detail: "1", filings: [{ packetId: "188957", packetType: "W-2", submitted: null, url: "https://webapps.rrc.texas.gov/CMPL/…188957", retrievedAt: "2026-11-23T00:00:00Z", sha256: "9431f7b5", bytes: 218024, pdf: new Uint8Array(), text: "", record: w2, error: null }] }
    : { api10, status: "none_on_file", detail: "none", filings: [] },
  leaseProduction: async lease => lease === "60509"
    ? { rows: [{ month: "1993-01", oilBbl: 1000, gasMcf: 0 }, { month: "2026-01", oilBbl: 0, gasMcf: 0 }, { month: "2026-02", oilBbl: null, gasMcf: null }], detail: "TRRC Production Data Query" }
    : null,
  usgsIndex: async () => ({ rows: parseUsgsIndex(fixture("usgs-gaines-extract.csv")), sha256: "x" }),
  trrcLogIndex: async api8s => new Map(api8s.filter(a => a === "16533004").map(a => [a, 3])),
  begAllowed: false, ...over,
});

describe("independent field research", () => {
  it("researches only the reservoir's own wells and carries W-2 evidence through", async () => {
    const inv = await researchField(odc, wells, adapters());
    expect(inv.wells.map(w => w.api10)).toEqual(["4216533004", "4216510001"]); // the Devonian well is a different reservoir
    expect(inv.wells[0].filings[0]).toMatchObject({ totalDepthTvdFt: 5601, leaseAcres: 1180, elevation: { ft: 3436, datum: "GL" }, logsRun: ["Gamma Ray (MWD)", "CDL", "CNS", "DOO", "MSFL"] });
    expect(inv.wells[0].filings[0].perforations).toHaveLength(4);
  });
  it("researches each wellbore once, carrying every lease the index lists it on", async () => {
    const queried: string[] = [];
    const inv = await researchField(odc, wells, adapters({ completions: async api10 => (queried.push(api10), { api10, status: "none_on_file", detail: "none", filings: [] }) }));
    expect(queried).toEqual(["4216533004", "4216510001"]);
    expect(inv.wells[1].leases).toEqual([{ lease: "60509", district: "8A" }, { lease: "14995", district: "8A" }]);
  });
  it("matches USGS logs through the wells' own survey sections and checks depth coverage against the perforated interval", async () => {
    const inv = await researchField(odc, wells, adapters());
    expect(inv.usgsLogs.map(l => l.scanId).sort()).toEqual(["0830001", "0830002", "0830027", "0830106"]);
    expect(inv.usgsLogs.find(l => l.scanId === "0830002")!.coversInterval).toBe(true);
    expect(inv.sources.find(s => s.id === "usgs-logs")).toMatchObject({ status: "retrieved", access: "bulk_download_required" });
  });
  it("reports partial production coverage, BEG as not queried, and every engine input it cannot supply", async () => {
    const inv = await researchField(odc, wells, adapters());
    expect(inv.production).toHaveLength(1);
    expect(inv.production[0]).toMatchObject({ lease: "60509", months: 3, reportedMonths: 2, first: "1993-01", last: "2026-02", cumulativeOilBbl: 1000, coverage: "partial" });
    expect(inv.sources.find(s => s.id === "trrc-production")!.detail).toMatch(/2 of 3 months reported.*no online rows for 8A-14995/);
    expect(inv.sources.find(s => s.id === "beg-continuum")!.detail).toMatch(/permission .* is pending/);
    const missing = inv.needs.filter(n => n.status === "not_found").map(n => n.input);
    expect(missing).toEqual(["Formation tops", "Porosity and resistivity logs (for φ, Sw, net pay)", "Mapped oil-bearing area", "Oil formation volume factor (PVT)", "Reservoir pressure history", "Production since first production"]);
    expect(inv.needs.find(n => n.input.startsWith("Porosity"))!.evidence).toMatch(/porosity logs run in 1 wells; TRRC holds raster logs for 1 wells; USGS holds 4 scanned logs/);
  });
  it("records a failed source as failed, not as an empty answer", async () => {
    const inv = await researchField(odc, wells, adapters({ completions: async api10 => ({ api10, status: "failed", detail: "TRRC timeout", filings: [] }), usgsIndex: async () => null }));
    expect(inv.sources.find(s => s.id === "trrc-w2")!.status).toBe("partial");
    expect(inv.sources.find(s => s.id === "usgs-logs")!.status).toBe("failed");
  });
  it("finds the wells TRRC holds logs for and the imaged log headers in their completion packets, and says logs are raster and browser-only", async () => {
    const withHeader = adapters({ completions: async api10 => api10 === "4216533004"
      ? { api10, status: "found", detail: "1", filings: [{ packetId: "188957", packetType: "W-2", submitted: null, url: "u", retrievedAt: "t", sha256: "s", bytes: 1, pdf: new Uint8Array(), text: "", record: w2, error: null,
          attachments: [{ form: "W-2", url: "https://webapps.rrc.texas.gov/CMPL/viewPdfReportFormAction.do?method=cmplW2FormPdf&packetSummaryId=188957", imaged: false }, { form: "L-1 Header", url: "https://webapps.rrc.state.tx.us/dpimages/r/1", imaged: true }] }] }
      : { api10, status: "none_on_file", detail: "none", filings: [] } });
    const inv = await researchField(odc, wells, withHeader);
    expect(inv.wells.map(w => [w.api10, w.trrcLogRecords, w.logHeaders])).toEqual([["4216533004", 3, ["https://webapps.rrc.state.tx.us/dpimages/r/1"]], ["4216510001", 0, []]]);
    expect(inv.sources.find(s => s.id === "trrc-well-logs")).toMatchObject({ status: "retrieved", access: "browser_only", detail: expect.stringMatching(/^3 log records for 1 of 2 wells \(42-165-33004\); imaged log headers attached to the completion packets of 1 wells/) });
    expect(inv.needs.find(n => n.input.startsWith("Porosity"))!.evidence).toMatch(/TRRC holds raster logs for 1 wells.*need curve digitization/);
  });
  it("records an unreadable TRRC log index as failed and leaves per-well counts unknown", async () => {
    const inv = await researchField(odc, wells, adapters({ trrcLogIndex: async () => { throw Error("503"); } }));
    expect(inv.sources.find(s => s.id === "trrc-well-logs")!.status).toBe("failed");
    expect(inv.wells.every(w => w.trrcLogRecords === null)).toBe(true);
  });
  it("retrieves only the scanned logs that span the target interval, and reports a skipped or failed scan as such", async () => {
    const requested: string[] = [];
    const inv = await researchField(odc, wells, adapters({ usgsScan: async log => {
      requested.push(log.scanId);
      if (log.scanId === "0830001") return { status: "skipped", bytes: 102_598_679, sha256: null, detail: "0830001 is 102.6 MB, over the 50 MB limit" };
      if (log.scanId === "0830106") throw Error("S3 answered 503");
      return { status: "retrieved", bytes: 7_705_927, sha256: "1bdc4111", detail: "F-G.zip → Gaines_083/0830002.pdf" };
    } }));
    expect(requested.sort()).toEqual(["0830001", "0830002", "0830106"]); // 0830027 starts at 7,798 ft, below the perforations
    expect(inv.usgsLogs.find(l => l.scanId === "0830027")!.scan).toBeNull();
    expect(inv.sources.find(s => s.id === "usgs-logs")).toMatchObject({ status: "partial", access: "free",
      detail: expect.stringMatching(/1 retrieved \(7\.7 MB\) from the public archive by byte range, each CRC-checked; 1 skipped \(0830001 is 102\.6 MB.*\); 1 failed \(S3 answered 503\)/) });
  });
  it("records a production source that throws as a failed lease, never as a lease without production", async () => {
    const inv = await researchField(odc, wells, adapters({ leaseProduction: async () => { throw Error("PDQ returned HTTP 503"); } }));
    expect(inv.production).toEqual([]);
    expect(inv.productionFailures).toEqual([{ lease: "60509", district: "8A", error: "PDQ returned HTTP 503" }, { lease: "14995", district: "8A", error: "PDQ returned HTTP 503" }]);
    expect(inv.sources.find(s => s.id === "trrc-production")).toMatchObject({ status: "failed", detail: expect.stringMatching(/8A-60509 could not be read \(PDQ returned HTTP 503\)/) });
  });
});
