import { readFileSync } from "node:fs";
import path from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { api10Of, dateOf, fileFormat, headerOf, listLinks, logFamilies, monthKey, petrophysicalUse, recordsOfSheet } from "../catalog";
import { catalogIdCandidates, planImport, sniffFormat } from "../import";
import { apiFromFolders, downloadsDecision, isPartialOrHidden, rerunKey, shouldRerun } from "../inbox";
import { readWorkbook, rkValue } from "../sheets";

const fx = (n: string) => readFileSync(path.join(__dirname, "fixtures", n));
const src = { month: "2013-12", sourceUrl: "https://www.rrc.texas.gov/media/uyglfufq/dec2013.zip", sourceSha256: "x", file: null };

/** A minimal xlsx (stored zip) with one sheet, for the Office Open XML reader. */
function xlsx(rows: (string | number)[][]): Buffer {
  const shared: string[] = [];
  const si = (s: string) => { const i = shared.indexOf(s); return i >= 0 ? i : shared.push(s) - 1; };
  const col = (i: number) => String.fromCharCode(65 + i);
  const sheet = `<worksheet><sheetData>${rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => typeof v === "number" ? `<c r="${col(ci)}${ri + 1}"><v>${v}</v></c>` : `<c r="${col(ci)}${ri + 1}" t="s"><v>${si(v)}</v></c>`).join("")}</row>`).join("")}</sheetData></worksheet>`;
  const files: [string, string][] = [
    ["xl/workbook.xml", `<workbook><sheets><sheet name="08" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`],
    ["xl/sharedStrings.xml", `<sst>${shared.map(s => `<si><t>${s.replace(/&/g, "&amp;")}</t></si>`).join("")}</sst>`],
    ["xl/worksheets/sheet1.xml", sheet],
  ];
  const locals: Buffer[] = [], central: Buffer[] = [];
  let off = 0;
  for (const [name, text] of files) {
    const data = Buffer.from(text), comp = deflateRawSync(data), nb = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(crc32(data), 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nb.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(crc32(data), 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nb, comp); central.push(ch, nb); off += 30 + nb.length + comp.length;
  }
  const cd = Buffer.concat(central), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

describe("TRRC monthly Well Log List readers", () => {
  it("reads a zipped BIFF8 list (December 2013): 15 district sheets, 585 logs, values as TRRC filed them", () => {
    const books = readWorkbook(fx("trrc-well-log-list-2013-12.zip"));
    expect(books).toHaveLength(1);
    expect(books[0].file).toBe("dec2013.xls");
    const sheets = books[0].sheets;
    expect(sheets).toHaveLength(15);
    const recs = sheets.flatMap(s => recordsOfSheet(s, src).records);
    expect(recs).toHaveLength(585);
    // First row of sheet 01, as xlrd reads it.
    expect(recs[0]).toMatchObject({ id: "214-001-001775-16-1.tif", api10: "4217732129", district: "01", fieldName: "EAGLEVILLE EAGLE FORD", fieldNumber: "27135500", leaseNumber: "9658",
      leaseName: "ULLMAN UNIT", wellNumber: "2H", operator: "EOG RESOURCES INC", county: "GONZALES", countyCode: "177", oilGasCode: "O", topFt: 2500, bottomFt: 16390,
      logDate: "2010-11-02", scanDate: "2013-11-19", imageMb: 1.64, description: "ACOUSTIC POROSITY", families: ["sonic"], format: "tiff" });
    expect(recs[0].listing).toMatchObject({ month: "2013-12", sheet: "01", row: 2 });
  });

  it("reads the July 2025 list TRRC published as an Outlook message inside a zip", () => {
    const books = readWorkbook(fx("trrc-well-log-list-2025-07.zip"));
    expect(books.map(b => b.file)).toEqual(["RRC Well Log Master Inventory.msg"]);
    const recs = books[0].sheets.flatMap(s => recordsOfSheet(s, { ...src, month: "2025-07" }).records);
    expect(recs).toHaveLength(802);
    expect(recs[0]).toMatchObject({ api10: "4247944564", fieldName: "HAWKVILLE (EAGLEFORD SHALE)" });
    expect(recs.filter(r => r.format === "las").length).toBeGreaterThan(100);
  });

  it("reads an xlsx list and maps columns by header, in any order", () => {
    const book = readWorkbook(xlsx([["Image path", "API Number", "Log Description", "Top Log Interval", "Bottom Total Depth", "Document Date", "County Name", "Field Name"],
      ["abc_1.las", "16537711", "Gamma Ray / Compensated Neutron / Density", 4600, 5783, "2018-10-18", "GAINES", "O D C (SAN ANDRES)"],
      ["abc_2.tif", 3312345, "MUD LOG", 0, 9000, "0000-00-00", "ANDREWS", "X"]]));
    const recs = recordsOfSheet(book[0].sheets[0], src).records;
    expect(recs[0]).toMatchObject({ id: "abc_1.las", api10: "4216537711", format: "las", topFt: 4600, bottomFt: 5783, logDate: "2018-10-18", families: ["gamma_ray", "density", "neutron"] });
    expect(recs[1]).toMatchObject({ api10: "4203312345", logDate: null, families: ["mud_log"], format: "tiff" }); // numeric API lost its leading zero; placeholder date rejected
  });
});

describe("normalization", () => {
  it("classifies log descriptions and WLOG_TYPE codes into measurement families", () => {
    expect(logFamilies("COMBINATION: RESISTIVITY/NEUTRON/DENSITY POROSITY")).toEqual(["resistivity", "density", "neutron"]);
    expect(logFamilies("Measure While Drilling (MWD)")).toEqual(["mwd"]);
    expect(logFamilies("PHASOR INDUCTION SFL GAMMA RAY DOWNLOG", 1)).toEqual(["resistivity", "gamma_ray"]);
    expect(logFamilies("CEMENT BOND LOG")).toEqual(["bond"]);
    expect(logFamilies("DIPOLE SONIC")).toEqual(["sonic"]);
    expect(logFamilies(null, 15)).toEqual(["resistivity", "neutron", "density"]);
    expect(petrophysicalUse(["resistivity"])).toEqual({ porosity: false, saturation: true, shale: false });
  });
  it("normalizes identifiers, dates, formats and month labels", () => {
    expect(api10Of("16537711")).toBe("4216537711");
    expect(api10Of(3312345)).toBe("4203312345");
    expect(api10Of("42-165-37711")).toBe("4216537711");
    expect(dateOf("0000-00-00")).toBeNull();
    expect(dateOf("2006-07-03 07:59:43")).toBe("2006-07-03");
    expect(dateOf(45000)).toBe("2023-03-15");
    expect(fileFormat("x.TIFF")).toBe("tiff");
    expect(monthKey("October 2026")).toBe("2026-10");
    expect(rkValue((123 << 2) | 2)).toBe(123);
    expect(rkValue(((123 << 2) | 2 | 1) >>> 0)).toBe(1.23);
  });
  it("finds the header row and the month links on the TRRC page", () => {
    expect(headerOf([["junk"], ["DOCSCAN_DT", "IMAGE_FILE", "DOC_DATE", "LEASE_NAME", "API_NO", "WLOG_TYPE", "SCALE_25"]])?.row).toBe(1);
    const links = listLinks(`<a href="/media/abc/oct.xlsx">October 2026</a><a href="/media/abc/oct.xlsx">October 2026</a><a href="/other">October 2026</a><a href="/media/q/notice.pdf">Notice</a>`);
    expect(links).toEqual([{ month: "2026-10", label: "October 2026", url: "https://www.rrc.texas.gov/media/abc/oct.xlsx" }]);
  });
});

describe("importing a file into the log library", () => {
  const LAS = (uwi: string) => Buffer.from(`~V\n VERS. 2.0 :\n WRAP. NO :\n~W\n STRT.FT 1 :\n STOP.FT 2 :\n STEP.FT 1 :\n NULL. -999.25 :\n UWI . ${uwi} :\n~C\n DEPT.FT :\n GR .GAPI :\n~A\n1 10\n2 11\n`, "latin1");
  const tif = Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
  const base = { source: "trrc_imaged_records_manual" as const, detail: { retrievedOn: "2026-12-02" }, ownerId: null };
  it("sniffs the format from the bytes and finds TRRC's file name inside a download name", () => {
    expect(sniffFormat(tif, "x.pdf")).toBe("tiff");
    expect(sniffFormat(Buffer.from("%PDF-1.4"), "x.tif")).toBe("pdf");
    expect(sniffFormat(LAS("42-165-37711"), "x.txt")).toBe("las");
    expect(catalogIdCandidates("dl/API_16537711__070a7684f2d17be2d65d98bd9fb263_1539913785.tif")).toContain("070a7684f2d17be2d65d98bd9fb263_1539913785.tif");
  });
  it("attributes a file only through the catalog, its LAS header or an explicit API, and refuses disagreement", () => {
    const hit = { id: "070a7684f2d17be2d65d98bd9fb263_1539913785.tif", api10: "4216537711", format: "tiff" };
    const ok = planImport({ ...base, name: "download.tif", bytes: tif }, hit);
    expect(ok.row).toMatchObject({ api10: "4216537711", catalog_id: hit.id, format: "tiff", storage_path: expect.stringMatching(/^public\/[0-9a-f]{64}\.tif$/), source_kind: "trrc_imaged_records_manual" });
    expect(planImport({ ...base, name: "unknown.tif", bytes: tif }, null)).toMatchObject({ ok: false, reason: expect.stringMatching(/cannot be established/) });
    expect(planImport({ ...base, name: "unknown.tif", bytes: tif, api10: "42-165-37711" }, null).row?.api10).toBe("4216537711");
    expect(planImport({ ...base, name: "a.las", bytes: LAS("42-165-37750") }, null).row).toMatchObject({ api10: "4216537750", catalog_id: null, format: "las" });
    expect(planImport({ ...base, name: "a.las", bytes: LAS("42-165-37750") }, { ...hit, format: "las" })).toMatchObject({ ok: false, reason: expect.stringMatching(/disagrees/) });
    expect(planImport({ ...base, ownerId: "11111111-1111-1111-1111-111111111111", name: "a.las", bytes: LAS("42-165-37750") }, null).row?.storage_path).toMatch(/^11111111-1111-1111-1111-111111111111\//);
    expect(planImport({ ...base, name: "notes.txt", bytes: Buffer.from("hello") }, null).reason).toMatch(/not a LAS/);
  });
});

describe("the well-log inbox", () => {
  const ids = new Set(["070a7684f2d17be2d65d98bd9fb263_1539913785.tif"]), apis = ["4216537711"];
  it("reads a Downloads file only when its name carries an expected TRRC file name", () => {
    expect(downloadsDecision("070a7684f2d17be2d65d98bd9fb263_1539913785.tif", ids, apis)).toBe("import");
    expect(downloadsDecision("070a7684f2d17be2d65d98bd9fb263_1539913785 (1).tif", ids, apis)).toBe("import");
    expect(downloadsDecision("070a7684f2d17be2d65d98bd9fb263_1539913785.tif.crdownload", ids, apis)).toBeNull();
    expect(downloadsDecision("well 16537711 log.tif", ids, apis)).toBe("hint");
    expect(downloadsDecision("42-165-37711.tif", ids, apis)).toBe("hint");
    for (const n of ["ODC 14 chart.pdf", "ODC 35W scan.pdf", "ODC_Combined.pdf", "Decision-Record.pdf", "report-916537711.pdf"]) expect(downloadsDecision(n, ids, apis)).toBeNull();
  });
  it("takes a well from the nearest API-named folder", () => {
    expect(apiFromFolders("4216537711/scan.tif")).toBe("4216537711");
    expect(apiFromFolders("16537750/sub/scan.tif")).toBe("4216537750");
    expect(apiFromFolders("42-165-37761/scan.tif")).toBe("4216537761");
    expect(apiFromFolders("scan.tif")).toBeNull();
    expect(isPartialOrHidden(".DS_Store")).toBe(true);
  });
  it("reruns once per set of held files, when all are in or arrivals have settled", () => {
    expect(rerunKey("a", ["x", "y"])).toBe(rerunKey("a", ["y", "x"]));
    expect(rerunKey("a", ["x"])).not.toBe(rerunKey("a", ["x", "y"]));
    expect(rerunKey("a", ["x"])).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const base = { expected: 11, held: 3, importedSinceRerun: 3, lastImportAt: 1_000, now: 2_000, settleMs: 900_000 };
    expect(shouldRerun(base)).toBe(false);
    expect(shouldRerun({ ...base, held: 11 })).toBe(true);
    expect(shouldRerun({ ...base, now: 1_000 + 900_000 })).toBe(true);
    expect(shouldRerun({ ...base, importedSinceRerun: 0, held: 11 })).toBe(false);
  });
});
