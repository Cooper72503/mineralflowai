import { describe, expect, it } from "vitest";
import { FORMATIONS, compareStratigraphic, formationUnit, isWithin, normaliseFormation } from "../formations";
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
    for (const s of ["QUEEN CITY", "VILLAGE BEND", "GAS/OIL CONTACT", "LIME", "N/A", "", "HOLT"]) expect(normaliseFormation(s).canonical, s).toBeNull();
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
