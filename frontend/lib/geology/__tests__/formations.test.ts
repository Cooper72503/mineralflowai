import { describe, expect, it } from "vitest";
import { FORMATIONS, compareStratigraphic, formationUnit, isWithin, normaliseFormation, unitWithLithology } from "../formations";
import { matchFiledName } from "../regional/sources";

const same = (s: string, canonical: string) => { const m = normaliseFormation(s); expect([m.canonical, m.match === "exact" || m.match === "alias"], s).toEqual([canonical, true]); };
const n = (s: string) => { const m = normaliseFormation(s); return [m.canonical, m.match] as const; };

describe("formation dictionary", () => {
  it("covers the conventional Permian column in stratigraphic order", () => {
    const column = ["Rustler", "Salado", "Tansill", "Yates", "Seven Rivers", "Queen", "Grayburg", "San Andres", "Glorieta", "Clear Fork", "Tubb", "Wichita-Albany", "Wolfcamp", "Cisco", "Canyon", "Strawn", "Atoka", "Morrow", "Mississippian", "Barnett", "Woodford", "Devonian", "Silurian", "Fusselman", "Montoya", "Simpson", "Ellenburger"];
    for (const c of column) expect(formationUnit(c), c).not.toBeNull();
    for (let i = 1; i < column.length; i++) expect(compareStratigraphic(column[i - 1], column[i]), `${column[i - 1]} above ${column[i]}`).toBeLessThan(0);
    for (const c of ["Upper Spraberry", "Middle Spraberry", "Jo Mill", "Lower Spraberry", "Dean"]) expect(isWithin(c, "Spraberry") || c === "Dean").toBe(true);
    expect(compareStratigraphic("Wolfcamp A", "Wolfcamp B")).toBeLessThan(0);
    expect(compareStratigraphic("Avalon", "Third Bone Spring")).toBeLessThan(0);
    expect(compareStratigraphic("Bell Canyon", "Brushy Canyon")).toBeLessThan(0);
    expect(isWithin("Tubb", "Clear Fork") && isWithin("Paddock", "Yeso") && isWithin("Wolfcamp D", "Wolfcamp") && isWithin("Waddell", "Simpson")).toBe(true);
    expect(new Set(FORMATIONS.map(f => f.canonical)).size).toBe(FORMATIONS.length);
  });

  it("normalises names as filed: remarks, top words, underscores, misspellings", () => {
    same("SAN ANDRES - ACTIVE CO2 FLOOD; HIGH FLOWS; H2S; CO", "San Andres");
    expect(normaliseFormation("WOLFCAMP - HIGH PRESSURE, H2S").remark).toBe("HIGH PRESSURE, H2S");
    same("TOP OF LOWER SPRABERRY", "Lower Spraberry");
    same("T DEAN", "Dean");
    same("CLEARFORK", "Clear Fork");
    same("CLRFK", "Clear Fork");
    same("CLEARFORK, UPPER", "Upper Clear Fork");
    same("WITCHITA ALBANY", "Wichita-Albany");
    same("WICHITA/ALBANY", "Wichita-Albany");
    same("CASTILLE", "Castile");
    same("GLORIETTA", "Glorieta");
    same("SAN ANDERS", "San Andres");
    same("SECOND BONE SPRING_SAND", "Second Bone Spring");
    same("BSPG3", "Third Bone Spring");
    same("WFMP A", "Wolfcamp A");
    same("JO-MILL", "Jo Mill");
    same("PRECAMBRIAN (UNDIFFERENTIATED)", "Precambrian");
    const f = normaliseFormation("GARYBURG");
    expect([f.canonical, f.fuzzy]).toEqual(["Grayburg", true]);
  });

  it("keeps sub-units, combinations, zone names and system names interpretive", () => {
    expect(normaliseFormation("SAN ANDRES P1")).toMatchObject({ canonical: "San Andres", match: "interpretive", subunit: "P1" });
    expect(normaliseFormation("WOLFCAMP A1")).toMatchObject({ canonical: "Wolfcamp A", match: "interpretive", subunit: "A1" });
    expect(normaliseFormation("SPRABERRY / DEAN")).toMatchObject({ canonical: "Spraberry", match: "interpretive", parts: ["Spraberry", "Dean"] });
    expect(n("1ST SLAUGHTER")).toEqual(["San Andres", "interpretive"]);
    expect(n("THIRTYONE")).toEqual(["Devonian", "interpretive"]);
    expect(n("CLINE")).toEqual(["Cline", "exact"]);
    expect(n("PHANTOM (WOLFCAMP)")).toEqual(["Wolfcamp", "interpretive"]);
    expect(n("STRAWN SHALE")).toEqual(["Strawn", "alias"]);
    expect(n("LOWER GRAYBURG")).toEqual(["Grayburg", "interpretive"]);
  });

  it("marks base picks and refuses non-units and other basins' units", () => {
    expect(normaliseFormation("BASE DEAN")).toMatchObject({ canonical: "Dean", boundary: "base", match: "interpretive" });
    expect(normaliseFormation("BASE OF SALT")).toMatchObject({ canonical: "Salado", boundary: "base" });
    for (const s of ["VILLAGE BEND", "GAS/OIL CONTACT", "LIME", "N/A", "", "COTTON VALLEY LIME", "FRIO CLAY", "MCKNIGHT"]) expect(normaliseFormation(s).canonical, s).toBeNull();
    // Other basins' units are their own units, never the Permian unit whose word they contain (Queen City is not the Queen).
    expect(n("QUEEN CITY")).toEqual(["Queen City", "exact"]);
    expect(n("SAN MIGUEL")).toEqual(["San Miguel", "exact"]);
    // A Permian field-zone name located by the filed tops is interpretive only.
    expect(n("HOLT")).toEqual(["San Andres", "interpretive"]);
  });

  it("covers the Gulf Coast, East Texas, Fort Worth and Anadarko columns in order, without merging units", () => {
    const gulf = ["Miocene", "Oakville", "Catahoula", "Frio", "Vicksburg", "Jackson Group", "Yegua", "Cook Mountain", "Sparta", "Weches", "Queen City", "Reklaw", "Carrizo", "Wilcox Group", "Midway Group",
      "Escondido", "Olmos", "San Miguel", "Anacacho", "Austin Chalk", "Eagle Ford", "Woodbine", "Buda", "Del Rio", "Georgetown", "Edwards", "Paluxy", "Glen Rose", "Rodessa", "Pearsall", "Sligo", "Hosston",
      "Cotton Valley Group", "Bossier", "Haynesville", "Smackover", "Louann Salt"];
    for (let i = 1; i < gulf.length; i++) expect(compareStratigraphic(gulf[i - 1], gulf[i]), `${gulf[i - 1]} above ${gulf[i]}`).toBeLessThan(0);
    expect(isWithin("Rodessa", "Glen Rose") && isWithin("Glen Rose", "Trinity Group") && isWithin("James", "Pearsall") && isWithin("Bossier", "Cotton Valley Group") && isWithin("Olmos", "Navarro Group") && isWithin("Yegua", "Claiborne Group")).toBe(true);
    expect(isWithin("Forestburg", "Barnett") && isWithin("Brown Dolomite", "Wolfcamp")).toBe(true);
    // Equivalent names stay separate units with the same order.
    expect(formationUnit("Travis Peak")?.equivalents).toContain("Hosston");
    expect(compareStratigraphic("Travis Peak", "Hosston")).toBe(0);
    expect(n("PETTIT")).toEqual(["Pettet", "alias"]);
    expect(compareStratigraphic("Pettet", "Sligo")).toBe(0);
    expect(compareStratigraphic("Caddo", "Strawn")).toBeGreaterThan(0);
    expect(compareStratigraphic("Caddo", "Marble Falls")).toBeLessThan(0);
    for (const f of FORMATIONS.filter(x => x.order < 100 || (x.order > 100 && x.order < 300) || ["Caddo", "Chappel", "Forestburg", "Viola", "Brown Dolomite"].includes(x.canonical)))
      if (f.level !== "system" && f.level !== "series" && !["Triassic", "Dockum Group", "Tecovas", "Santa Rosa"].includes(f.canonical)) expect(f.note ?? "", f.canonical).toMatch(/Usage: /);
  });

  it("strips filing qualifiers and keeps them as flags", () => {
    expect(normaliseFormation("EDWARDS - H2S")).toMatchObject({ canonical: "Edwards", match: "exact", remark: "H2S", flags: ["h2s"] });
    expect(normaliseFormation("WILCOX - DISPOSAL")).toMatchObject({ canonical: "Wilcox Group", match: "alias", flags: ["disposal"] });
    expect(normaliseFormation("QUEEN CITY - INJECTION/DISPOSAL; POSSIBLE LOST CIR")).toMatchObject({ canonical: "Queen City", remark: "INJECTION/DISPOSAL; POSSIBLE LOST CIR", flags: ["disposal", "injection", "lost_circulation"] });
    expect(normaliseFormation("ESCONDITO - INJECTION/DISPOSAL; H2S")).toMatchObject({ canonical: "Escondido", flags: ["h2s", "disposal", "injection"] });
    expect(normaliseFormation("CATAHOULA-FRIO - INJECTION/DISPOSAL")).toMatchObject({ canonical: "Catahoula", match: "interpretive", parts: ["Catahoula", "Frio"] });
    expect(normaliseFormation("NACATOCH - OVER PRESSURED, WATER FLOW").flags).toEqual(["overpressure", "water_flow"]);
    expect(normaliseFormation("SAN ANDRES - ACTIVE CO2 FLOOD; HIGH FLOWS; H2S; CO").flags).toEqual(["h2s", "high_flows", "co2_flood"]);
    expect(normaliseFormation("WOLFCAMP").flags).toEqual([]);
    expect(normaliseFormation("LOWER EAGLE FORD")).toMatchObject({ canonical: "Eagle Ford", match: "interpretive", subunit: "LOWER" });
    // "NAME (RESERVOIR)": a local name of another system defers to the parenthesis.
    expect(n("TAYLOR (STRAWN)")).toEqual(["Strawn", "interpretive"]);
  });

  it("holds the Eastern Shelf units operators file, in published order, each citing its source", () => {
    // Order (BEG Geologic Atlas, Abilene sheet; Brown 1969; Wright): Coleman Junction, Noodle Creek (Camp Colorado,
    // basal Moran), Saddle Creek (basal Pueblo, on the Harpersville), Flippen (upper Harpersville), Cisco, Gunsight.
    const col = ["Coleman Junction", "Noodle Creek", "Saddle Creek", "Cisco", "Flippen", "Gunsight", "Canyon"];
    for (let i = 1; i < col.length; i++) expect(compareStratigraphic(col[i - 1], col[i]), `${col[i - 1]} above ${col[i]}`).toBeLessThan(0);
    expect(isWithin("Noodle Creek", "Wolfcamp") && isWithin("Saddle Creek", "Wolfcamp") && isWithin("Flippen", "Cisco")).toBe(true);
    expect(isWithin("Flippen", "Wolfcamp") || isWithin("Saddle Creek", "Cisco")).toBe(false);
    for (const c of ["Noodle Creek", "Saddle Creek", "Flippen"]) {
      const f = formationUnit(c)!;
      expect(f.setting).toBe("Eastern Shelf");
      expect(f.note, c).toMatch(/Usage: .*(Geologic atlas of Texas|Bureau of Economic Geology)/);
    }
    expect(formationUnit("Flippen")!.note).toMatch(/Virgilian \(Wright\), Wolfcampian \(Henningsen 1985\)/);
    expect(formationUnit("Saddle Creek")!.note).toMatch(/Geolex entry gives Late Pennsylvanian \(Virgilian\)/);
    // Spellings as filed (TRRC packets and Full Wellbore).
    same("NOODLE CREEK - DISPOSAL", "Noodle Creek");
    same("NOODLE CRK", "Noodle Creek");
    same("NODDLE CREEK", "Noodle Creek");
    same("CAMP COLORADO", "Noodle Creek");
    same("SADDLECREEK", "Saddle Creek");
    same("SADDLE CRK", "Saddle Creek");
    same("SADDLE CREEK LS", "Saddle Creek");
    same("FLIPPEN LIME", "Flippen");
    same("FLIPPIN", "Flippen");
    same("GUNSITE", "Gunsight");
    same("GUNSITE LIME", "Gunsight");
    same("GUN SITE", "Gunsight");
    // A sand in a limestone unit is a part of it, not its top; Swastika has no published position and stays unlisted.
    expect(n("FLIPPEN SAND")).toEqual(["Flippen", "interpretive"]);
    expect(n("NOODLE CREEK SAND")).toEqual(["Noodle Creek", "interpretive"]);
    expect(n("SWASTIKA")).toEqual([null, null]);
  });

  it("reads a unit's name followed only by rock words, spelled out or abbreviated", () => {
    expect(unitWithLithology("CANYON SD.")).toBe("Canyon");
    expect(unitWithLithology("CANYON SD")).toBe("Canyon");
    expect(unitWithLithology("PALO PINTO LM.")).toBe("Palo Pinto");
    expect(unitWithLithology("CISCO SS")).toBe("Cisco");
    expect(unitWithLithology("SADDLE CREEK LS.")).toBe("Saddle Creek");
    expect(unitWithLithology("STRAWN SH")).toBe("Strawn");
    // Parts, benches, depths, base picks and other units' names stay unresolved.
    for (const x of ["CANYON SD., LO.", "LOWER CANYON SD", "CANYON REEF B", "CANYON SD 5200", "BASE CANYON SD", "COTTON VALLEY LM", "COTTON VALLEY LS", "SD", "CANYON"]) expect(unitWithLithology(x), x).toBeNull();
  });

  it("regional catalog matching still works and gains the dictionary's aliases", () => {
    const wcA = { names: { exact: ["wolfcamp a", "wc a"], interpretive: ["wolfcamp"] } };
    expect(matchFiledName("WOLFCAMP A", wcA)).toBe("exact");
    expect(matchFiledName("Wolfcamp", wcA)).toBe("interpretive");
    expect(matchFiledName("WOLFCAMP B", wcA)).toBeNull();
    expect(matchFiledName("WFMP A", wcA)).toBe("exact");
    expect(matchFiledName("WOLFCAMP A1", wcA)).toBe("interpretive");
    expect(matchFiledName("BASE WOLFCAMP A", wcA)).toBeNull();
  });
});

describe("normaliseFormation memo", () => {
  it("answers a repeated name exactly as the first time, and a caller's changes do not reach the memo", () => {
    for (const name of ["SAN ANDRES", "SPRBRY", "WOLFCAMP A1", "BASE WOLFCAMP A", "CLEARFORK/TUBB", "UNKNOWN XYZ", ""]) {
      const first = normaliseFormation(name), copy = structuredClone(first);
      first.flags.push("changed by caller" as never);
      if (first.parts) first.parts.push("changed by caller");
      (first as { canonical: string | null }).canonical = "changed by caller";
      expect(normaliseFormation(name), name).toEqual(copy);
    }
  });
});
