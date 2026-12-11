/**
 * AC6: no mineral-owner name, care-of, mailing, owner or account number, acres or market value reaches a
 * customer-facing output for a viewer who is not internal staff, while decimal interest and interest type do;
 * internal staff still see every field. PDFs that show "Owner N" labels explain them. Synthetic sentinel data only.
 */
import { afterEach, describe, expect, it } from "vitest";
import { loadLeaseOwnership } from "../mineral-roll";
import { valueLeaseInterests } from "../interest-value";
import { mineralRollReader } from "../roll-access";
import { OWNER_LABEL_NOTE, redactLeaseOwnership } from "../redact";
import { containsLoose, customerOutputs, DECK, fakeServiceClient, leaks, numericLeaks, ROLL_IMPORT, ROLL_LEASE, ROLL_ROWS,
  SENTINEL_ACRES, SENTINEL_MARKET, SENTINEL_OWNERS, SENTINEL_TRACT_MARKET, SERIES } from "./sentinel-fixture";

const CUSTOMER = "0d6f3c1a-5b2e-4f7a-9c8d-1e2f3a4b5c6d";
const STAFF = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const client = () => fakeServiceClient({ mineral_roll_imports: [ROLL_IMPORT], mineral_roll_interests: ROLL_ROWS }) as never;
const before = process.env.MFAI_INTERNAL_USER_IDS;
afterEach(() => { if (before === undefined) delete process.env.MFAI_INTERNAL_USER_IDS; else process.env.MFAI_INTERNAL_USER_IDS = before; });

async function build(viewer: string) {
  const ownership = await loadLeaseOwnership(mineralRollReader(viewer, client()), ROLL_LEASE);
  const valuation = valueLeaseInterests(ownership, SERIES, DECK, 1);
  return { ownership, valuation, ...(await customerOutputs(ownership, valuation)) };
}
/** Owner decimals and interest types as each kind of output prints them. */
const DECIMAL = "0.8125";
const TYPE_IN = { json: "working_interest", pdf: "Working interest" } as const;

describe("owner data in customer-facing outputs", () => {
  it("non-internal viewer: no names, addresses, numbers, acres or market values; decimals and interest types remain", async () => {
    process.env.MFAI_INTERNAL_USER_IDS = STAFF;
    const { ownership, valuation, outputs } = await build(CUSTOMER);
    expect(ownership.status).toBe("matched");
    expect(ownership.ownerNamesWithheld).toBe(true);
    expect(ownership.owners.map(o => o.ownerName)).toEqual(["Owner 1", "Owner 2", "Owner 3"]);
    expect(ownership.owners.map(o => o.decimal)).toEqual([0.8125, 0.125, 0.0625]);
    expect(ownership.owners.map(o => o.interestType)).toEqual(["working_interest", "royalty", "overriding_royalty"]);
    expect(ownership.owners.every(o => o.inCareOf === null && o.mineralAccountNumber === null && o.acres === null && o.marketValue === null)).toBe(true);
    expect(ownership.tracts.every(t => t.marketValue === null)).toBe(true);
    expect(valuation.status).toBe("valued");
    expect(valuation.owners.map(o => o.ownerName)).toEqual(["Owner 1", "Owner 2", "Owner 3"]);
    expect(outputs.length).toBe(9);
    for (const o of outputs) {
      expect(leaks(o.text), `${o.name} leaks a sentinel string`).toBe(false);
      expect(numericLeaks(o.text), `${o.name} leaks a sentinel acres / market value`).toEqual([]);
      if (o.owners) {
        expect(containsLoose(o.text, DECIMAL), `${o.name} should show the decimal interest`).toBe(true);
        expect(containsLoose(o.text, TYPE_IN[o.owners]), `${o.name} should show the interest type`).toBe(true);
      }
    }
    // The owner table is still printed, under labels.
    expect(outputs.find(o => o.name.startsWith("run report"))!.text).toContain("Owner 1");
  }, 60000);

  it("every PDF that shows Owner labels explains them", async () => {
    process.env.MFAI_INTERNAL_USER_IDS = STAFF;
    const { outputs } = await build(CUSTOMER);
    const pdfs = outputs.filter(o => o.pdf);
    expect(pdfs.map(o => o.name)).toEqual(["Decision Record PDF (text)", "acquisition report PDF (text)", "run report ownership page PDF (text)"]);
    for (const o of pdfs) {
      expect(containsLoose(o.text, "Owner 1"), `${o.name} shows Owner labels`).toBe(true);
      expect(containsLoose(o.text, OWNER_LABEL_NOTE), `${o.name} explains the labels`).toBe(true);
    }
    // Staff see names, so no label note.
    const staff = await build(STAFF);
    for (const o of staff.outputs.filter(x => x.pdf)) expect(containsLoose(o.text, OWNER_LABEL_NOTE), `${o.name} (staff)`).toBe(false);
  }, 60000);

  it("internal staff see every field: names, decimals, interest types, acres and market values", async () => {
    process.env.MFAI_INTERNAL_USER_IDS = STAFF;
    const { ownership, outputs } = await build(STAFF);
    expect(ownership.ownerNamesWithheld).toBe(false);
    expect(ownership.owners.map(o => o.ownerName).sort()).toEqual([...SENTINEL_OWNERS].sort());
    expect(ownership.owners.map(o => o.acres).sort()).toEqual([...SENTINEL_ACRES].sort());
    expect(ownership.owners.map(o => o.marketValue).sort()).toEqual([...SENTINEL_MARKET].sort());
    expect(ownership.tracts[0].marketValue).toBe(SENTINEL_TRACT_MARKET);
    for (const name of ["ownership load (JSON)", "deal model (?format=json)", "deal engine model (?format=engine)"]) {
      const text = outputs.find(o => o.name === name)!.text;
      expect(leaks(text), `${name}: names`).toBe(true);
      for (const v of [...SENTINEL_ACRES, ...SENTINEL_MARKET]) expect(text, `${name}: ${v}`).toContain(String(v));
      expect(numericLeaks(text).length, `${name}: the numeric detector finds staff values`).toBeGreaterThan(0);
      expect(text).toContain(`"decimal":${DECIMAL}`);
      expect(text).toContain(`"interestType":"working_interest"`);
    }
    for (const name of ["Decision Record PDF (text)", "acquisition report PDF (text)", "run report ownership page PDF (text)"])
      expect(leaks(outputs.find(o => o.name === name)!.text), `${name} should show staff the owners`).toBe(true);
  }, 60000);

  it("redaction changes no computed figure: customers and staff get the same values, shares and decision", async () => {
    process.env.MFAI_INTERNAL_USER_IDS = STAFF;
    const customer = await build(CUSTOMER), staff = await build(STAFF);
    const strip = (_k: string, v: unknown) => (_k === "ownerName" || _k === "acres" || _k === "marketValue" || _k === "inCareOf" || _k === "mineralAccountNumber" || _k === "ownerNamesWithheld") ? undefined : v;
    expect(JSON.stringify(customer.valuation, strip)).toBe(JSON.stringify(staff.valuation, strip));
    expect(customer.ownership.tracts.map(t => t.productionShare)).toEqual(staff.ownership.tracts.map(t => t.productionShare));
    expect(JSON.stringify(customer.record, strip)).toBe(JSON.stringify(staff.record, strip));
  }, 60000);

  it("fails closed: with MFAI_INTERNAL_USER_IDS unset or empty nobody sees owner data", async () => {
    for (const value of [undefined, "", " , "]) {
      if (value === undefined) delete process.env.MFAI_INTERNAL_USER_IDS; else process.env.MFAI_INTERNAL_USER_IDS = value;
      const ownership = await loadLeaseOwnership(mineralRollReader(STAFF, client()), ROLL_LEASE);
      expect(ownership.ownerNamesWithheld).toBe(true);
      expect(leaks(JSON.stringify(ownership))).toBe(false);
      expect(numericLeaks(JSON.stringify(ownership))).toEqual([]);
    }
  });
});

describe("redactLeaseOwnership", () => {
  it("labels the same owner identically across tracts, keeps tract shares, and keeps tract and owner lists consistent", async () => {
    const rows = [...ROLL_ROWS, { ...ROLL_ROWS[0], cad_lease_number: "TST2", source_row: 9, owner_name: " sentinel-owner-7f3a ", market_value: 500 }];
    const raw = await loadLeaseOwnership({ client: fakeServiceClient({ mineral_roll_imports: [ROLL_IMPORT], mineral_roll_interests: rows }) as never, viewer: { userId: STAFF, internal: true } }, ROLL_LEASE);
    const r = redactLeaseOwnership(raw, { userId: CUSTOMER, internal: false });
    expect(r.tracts.length).toBe(2);
    // Each tract's share of lease production comes from the tracts' market values; the share stays, the values go.
    expect(r.tracts.map(t => t.productionShare)).toEqual(raw.tracts.map(t => t.productionShare));
    expect(r.tracts.every(t => t.marketValue === null)).toBe(true);
    const byRow = new Map(r.owners.map(o => [o.sourceRow, o.ownerName]));
    expect(byRow.get(2)).toBe(byRow.get(9));
    expect(new Set(r.owners.map(o => o.ownerName)).size).toBe(3);
    for (const t of r.tracts) for (const o of t.owners) expect(r.owners).toContain(o);
    expect(leaks(JSON.stringify(r))).toBe(false);
    expect(numericLeaks(JSON.stringify(r))).toEqual([]);
    // Deterministic: the same input gives the same labels.
    expect(redactLeaseOwnership(raw, { userId: CUSTOMER, internal: false }).owners.map(o => o.ownerName)).toEqual(r.owners.map(o => o.ownerName));
    // The input is not mutated (a staff copy stays intact).
    expect(raw.owners.some(o => o.ownerName.includes("SENTINEL"))).toBe(true);
    expect(raw.tracts.every(t => typeof t.marketValue === "number")).toBe(true);
  });
});
