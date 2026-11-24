import { describe, expect, it } from "vitest";
import { parseLas } from "../las";
import { normalizeLog } from "../curves";

/** Format fixture after the CWLS LAS 2.0 specification example (distributed by lasio as sample.las). Not a measurement. */
const CWLS_20 = `~VERSION INFORMATION
 VERS.                          2.0 :   CWLS LOG ASCII STANDARD -VERSION 2.0
 WRAP.                          NO  :   ONE LINE PER DEPTH STEP
~WELL INFORMATION BLOCK
#MNEM.UNIT       DATA TYPE    INFORMATION
#---------    -------------   ------------------------------
 STRT.M        1670.000000:
 STOP.M        1669.750000:
 STEP.M            -0.1250:
 NULL.           -999.2500:
 COMP.             COMPANY:   # ANY OIL COMPANY LTD.
 WELL.                WELL:   ANY ET AL OIL WELL #12
 FLD .               FIELD:   EDAM
 LOC .            LOCATION:   A9-16-49-20W3M
 PROV.            PROVINCE:   SASKATCHEWAN
 SRVC.     SERVICE COMPANY:   ANY LOGGING COMPANY LTD.
 DATE.            LOG DATE:   25-DEC-1988
 UWI .      UNIQUE WELL ID:   100091604920W300
~CURVE INFORMATION
#MNEM.UNIT      API CODE      CURVE DESCRIPTION
#---------    -------------   ------------------------------
 DEPT.M                      :  1  DEPTH
 DT  .US/M                   :  2  SONIC TRANSIT TIME
 RHOB.K/M3                   :  3  BULK DENSITY
 NPHI.V/V                    :  4   NEUTRON POROSITY
 SFLU.OHMM                   :  5  RXO RESISTIVITY
 SFLA.OHMM                   :  6  SHALLOW RESISTIVITY
 ILM .OHMM                   :  7  MEDIUM RESISTIVITY
 ILD .OHMM                   :  8  DEEP RESISTIVITY
~PARAMETER INFORMATION
#MNEM.UNIT        VALUE       DESCRIPTION
 BHT .DEGC   35.5000:   BOTTOM HOLE TEMPERATURE
 MATR.        0.0000:   NEUTRON MATRIX(0=LIME,1=SAND,2=DOLO)
~Other
     Note: The logging tools became stuck at 625 meters causing the data
     between 625 meters and 615 meters to be invalid.
~A  DEPTH     DT       RHOB        NPHI   SFLU    SFLA      ILM      ILD
1670.000   123.450 2550.000    0.450  123.450  123.450  110.200  105.600
1669.875   123.450 2550.000    0.450  123.450  123.450  110.200  105.600
1669.750   123.450 -999.2500    0.450  123.450  123.450  110.200  105.600
`;

describe("LAS reader", () => {
  it("reads the CWLS LAS 2.0 example: version, header items, curves, rows and nulls", () => {
    const las = parseLas(CWLS_20);
    expect(las.errors).toEqual([]);
    expect(las.version).toBe("2.0");
    expect(las.wrap).toBe(false);
    expect(las.well.WELL.value).toBe("WELL");
    expect(las.well.WELL.description).toBe("ANY ET AL OIL WELL #12");
    expect(las.depthUnit).toBe("m");
    expect(las.curves.map(c => c.mnemonic)).toEqual(["DEPT", "DT", "RHOB", "NPHI", "SFLU", "SFLA", "ILM", "ILD"]);
    expect(las.rows).toHaveLength(3);
    expect(las.rows[0]).toEqual([1670, 123.45, 2550, 0.45, 123.45, 123.45, 110.2, 105.6]);
    expect(Number.isNaN(las.rows[2][2])).toBe(true);
    expect(las.api10).toBeNull(); // a Canadian UWI, not a Texas API
  });

  it("converts curves to one unit system and refuses ambiguity and unknown units", () => {
    const n = normalizeLog(parseLas(CWLS_20));
    expect(n.depthFt[0]).toBeCloseTo(1670 * 3.28084, 6);
    expect(n.curves.rhob![0]).toBeCloseTo(2.55, 9);           // kg/m3 → g/cc
    expect(n.curves.dt![0]).toBeCloseTo(123.45 / 3.28084, 6); // µs/m → µs/ft
    expect(n.curves.rt![0]).toBe(105.6);                       // ILD is the only deep-resistivity mnemonic
    expect(n.neutronMatrix).toBeNull();                         // MATR is a code, not a named matrix: not guessed
    const twoDeep = parseLas(CWLS_20.replace(" ILM .OHMM", " LLD .OHMM"));
    expect(normalizeLog(twoDeep).unavailable.find(u => u.role === "rt")!.reason).toMatch(/Ambiguous deep resistivity: LLD, ILD/);
    expect(normalizeLog(twoDeep, { rt: "ILD" }).curves.rt![0]).toBe(105.6);
    const odd = parseLas(CWLS_20.replace("RHOB.K/M3", "RHOB.LB/FT3"));
    expect(normalizeLog(odd).unavailable.find(u => u.role === "rhob")!.reason).toMatch(/not a recognised bulk density unit/);
  });

  it("reads wrapped data and LAS 1.2 header values, and finds a Texas API", () => {
    const wrapped = parseLas(`~V\n VERS. 2.0 :\n WRAP. YES :\n~W\n STRT.FT 5000 :\n STOP.FT 5000.5 :\n NULL. -999.25 :\n UWI . 42-165-33004 : UNIQUE WELL ID\n~C\n DEPT.FT :\n GR.GAPI :\n RHOB.G/C3 :\n~A\n5000.0\n 45.2 2.71\n5000.5\n 50.1 2.65\n`);
    expect(wrapped.errors).toEqual([]);
    expect(wrapped.rows).toEqual([[5000, 45.2, 2.71], [5000.5, 50.1, 2.65]]);
    expect(wrapped.api10).toBe("4216533004");
    const v12 = parseLas(`~V\n VERS. 1.2 : CWLS LOG ASCII STANDARD\n WRAP. NO :\n~W\n STRT.FT 5000 :\n STOP.FT 5001 :\n NULL. -999.25 :\n WELL. WELL : ODC UNIT 30\n DATE. LOG DATE : 13-NOV-84\n API . API NUMBER : 4216533004\n~C\n DEPT.FT :\n GR.GAPI :\n~A\n5000 40\n5001 41\n`);
    expect(v12.version).toBe("1.2");
    expect(v12.wellName).toBe("ODC UNIT 30");
    expect(v12.date).toBe("13-NOV-84");
    expect(v12.api10).toBe("4216533004");
  });

  it("rejects LAS 3.0, wrong column counts, non-numeric values and out-of-order depths", () => {
    expect(parseLas(`~V\n VERS. 3.0 :\n`).errors[0]).toMatch(/LAS 3\.0 is not supported/);
    const bad = (a: string) => parseLas(`~V\n VERS. 2.0 :\n WRAP. NO :\n~W\n STRT.FT 1 :\n STOP.FT 3 :\n NULL. -999.25 :\n~C\n DEPT.FT :\n GR.GAPI :\n~A\n${a}`).errors;
    expect(bad("1 40\n2\n")[0]).toMatch(/Data line 2 has 1 values; 2 curves/);
    expect(bad("1 40\n2 abc\n")[0]).toMatch(/non-numeric/);
    expect(bad("1 40\n3 41\n2 42\n")[0]).toMatch(/not monotonic at row 3/);
  });
});
