import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseW2 } from "../w2";
import { parseUsgsIndex, surveyKey, usgsLogsForField } from "../usgs-logs";
import { packetAttachments } from "../trrc-completions";

const fixture = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8");

describe("TRRC Form W-2 reader (real filing: packet 188957, API 42-165-33004, ODC San Andres Unit well 30)", () => {
  const w2 = parseW2(fixture("w2-188957.txt"));
  it("reads the well's identity, location and dates from their labelled fields", () => {
    expect(w2).toMatchObject({ api10: "4216533004", wellNo: "30", lease: "ODC /SAN ANDRES/ UNIT", field: "O D C (SAN ANDRES)", rrcLease: "60509", fieldNumber: "66373750", district: "8A",
      location: { section: "272", block: "G", survey: "WT RR CO", abstract: null }, filingStatus: "Approved", filedOn: "2020-01-30", spudOn: "1984-11-01", firstProductionOn: "1984-11-13", completedOn: "1984-11-13", recompletion: true });
  });
  it("reads depths, perforated intervals, lease facts and the logs that were run", () => {
    expect(w2.totalDepthTvdFt).toBe(5601);
    expect(w2.plugBackTvdFt).toBe(5574);
    expect(w2.elevation).toEqual({ ft: 3436, datum: "GL" });
    expect(w2.leaseAcres).toBe(1180);
    expect(w2.producingWellsOnLease).toBe(20);
    expect(w2.perforations).toEqual([{ fromFt: 5415, toFt: 5432, openHole: false }, { fromFt: 5460, toFt: 5486, openHole: false }, { fromFt: 5502, toFt: 5540, openHole: false }, { fromFt: 5551, toFt: 5558, openHole: false }]);
    expect(w2.logsRun).toEqual(["Gamma Ray (MWD)", "CDL", "CNS", "DOO", "MSFL"]);
  });
  it("leaves blank fields blank and lists them, rather than reading them as zero", () => {
    expect(w2.formationTops).toEqual([]);
    expect(w2.potentialTest).toBeNull();
    expect(w2.totalDepthMdFt).toBeNull();
    expect(w2.blank).toEqual(expect.arrayContaining(["initial potential test", "formation record (tops)"]));
  });
  it("reads a formation record and potential test when a filing has them", () => {
    const t = fixture("w2-188957.txt")
      .replace("Formations Encountere Depth TVD Depth MD Remarks\nN/A", "Formations Encountere Depth TVD Depth MD Remarks\nSAN ANDRES Yes 4940 4940\nGLORIETA No 6100")
      .replace("Oil Gas\nOil Gravity - API - 60.: Casing", "Oil 42 Gas 12\nOil Gravity - API - 60.: 33.8 Casing");
    const r = parseW2(t);
    expect(r.formationTops).toEqual([{ formation: "SAN ANDRES", encountered: true, tvdFt: 4940, mdFt: 4940, remarks: "" }, { formation: "GLORIETA", encountered: false, tvdFt: 6100, mdFt: null, remarks: "" }]);
    expect(r.potentialTest).toMatchObject({ oilBopd: 42, gasMcfd: 12, gravityApi: 33.8 });
  });
});

describe("TRRC Form W-2, second layout (real filing: packet 195339, API 42-165-00588, ODC San Andres Unit well 21)", () => {
  const w2 = parseW2(fixture("w2-195339.txt"));
  it("reads a survey location written into the Survey field when Section and Block are left empty", () => {
    expect(w2.location).toEqual({ section: "278", block: "G", survey: "WT RR CO", abstract: null });
    expect(w2.blank).not.toContain("survey location");
  });
  it("reads the San Andres top, depths and dates of a 1960 well recompleted for injection", () => {
    expect(w2).toMatchObject({ api10: "4216500588", wellNo: "21", rrcLease: "60509", wellType: "Shut-In UIC", spudOn: "1960-01-01", completedOn: "2018-07-03",
      totalDepthTvdFt: 5600, plugBackTvdFt: 5230, leaseAcres: 1226.26, producingWellsOnLease: 25, elevation: { ft: 3431, datum: "GL" } });
    expect(w2.formationTops).toHaveLength(1);
    expect(w2.formationTops[0]).toMatchObject({ formation: "SAN ANDRES", encountered: true, tvdFt: 5300 });
  });
  it("reads \"None\" as no logs run and an N/A producing interval as no perforations, without borrowing the next line", () => {
    expect(w2.logsRun).toEqual([]);
    expect(w2.perforations).toEqual([]);
    expect(w2.blank).toEqual(expect.arrayContaining(["logs run", "producing interval (perforations)", "initial potential test"]));
  });
});

describe("TRRC completion packet attachments (real packet 188923, API 42-165-37711, ODC San Andres Unit well 70)", () => {
  it("lists every form and imaged attachment, including the imaged log header, with its view link", () => {
    const a = packetAttachments(fixture("packet-188923-forms.html"));
    expect(a.map(x => x.form)).toEqual(["W-2", "L-1", "W-12", "GAU LETTER", "L-1 Header", "W-12", "W-15"]);
    expect(a.find(x => x.form === "L-1")!.url).toBe("https://webapps.rrc.texas.gov/CMPL/viewPdfReportFormAction.do?method=cmplL1FormPdf&packetSummaryId=188923");
    expect(a.find(x => x.form === "L-1 Header")).toEqual({ form: "L-1 Header", url: "https://webapps.rrc.state.tx.us/dpimages/r/3889022", imaged: true });
    expect(a[2]).toEqual({ form: "W-12", url: null, imaged: false }); // listed, but TRRC offers no view
  });
});

describe("USGS scanned-log index (real extract, Gaines County, CC0)", () => {
  const rows = parseUsgsIndex(fixture("usgs-gaines-extract.csv"));
  it("reads rows, keeping -999 as unknown", () => {
    expect(rows).toHaveLength(6);
    const r = rows.find(x => x.scanId === "0830002")!;
    expect(r).toMatchObject({ county: "Gaines", owner: "Stanolind Oil & Gas", category: "Electric", topFt: 5164, bottomFt: 12450, section: "277", block: "G", survey: "W. T. RR.", archive: "PDF_LogScan_Dataset_Counties_F-G" });
  });
  it("matches logs to a field by survey block and section, normalising survey names", () => {
    expect(surveyKey("W. T. RR.")).toBe(surveyKey("WT RR CO"));
    const odcCells = [{ survey: "WT RR CO", block: "G", section: "272" }, { survey: "WT RR CO", block: "G", section: "277" }];
    const hits = usgsLogsForField(rows, "Gaines", odcCells, { topFt: 5415, baseFt: 5558 });
    expect(hits.map(h => h.scanId).sort()).toEqual(["0830001", "0830002", "0830027", "0830106"]); // the four scans of Oil Development F #1, Section 277
    expect(hits.find(h => h.scanId === "0830002")!.coversInterval).toBe(true);
    expect(usgsLogsForField(rows, "Gaines", [{ survey: "WT RR CO", block: "G", section: "999" }])).toEqual([]);
  });
});
