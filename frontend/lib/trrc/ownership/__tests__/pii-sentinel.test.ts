/**
 * AC6: no mineral-owner name, care-of, mailing, owner or account number reaches a customer-facing output for a
 * viewer who is not internal staff; internal staff still see the owners. Synthetic sentinel data only.
 */
import { afterEach, describe, expect, it } from "vitest";
import { loadLeaseOwnership } from "../mineral-roll";
import { valueLeaseInterests } from "../interest-value";
import { mineralRollReader } from "../roll-access";
import { redactLeaseOwnership } from "../redact";
import { customerOutputs, DECK, fakeServiceClient, leaks, ROLL_IMPORT, ROLL_LEASE, ROLL_ROWS, SENTINEL_OWNERS, SERIES } from "./sentinel-fixture";

const CUSTOMER = "0d6f3c1a-5b2e-4f7a-9c8d-1e2f3a4b5c6d";
const STAFF = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const client = () => fakeServiceClient({ mineral_roll_imports: [ROLL_IMPORT], mineral_roll_interests: ROLL_ROWS }) as never;
const before = process.env.MFAI_INTERNAL_USER_IDS;
afterEach(() => { if (before === undefined) delete process.env.MFAI_INTERNAL_USER_IDS; else process.env.MFAI_INTERNAL_USER_IDS = before; });

async function build(viewer: string) {
  const ownership = await loadLeaseOwnership(mineralRollReader(viewer, client()), ROLL_LEASE);
  const valuation = valueLeaseInterests(ownership, SERIES, DECK, 1);
  return { ownership, valuation, outputs: await customerOutputs(ownership, valuation) };
}

describe("owner PII never reaches a customer-facing output", () => {
  it("non-internal viewer: every output is free of sentinels, owners are labelled, values survive", async () => {
    process.env.MFAI_INTERNAL_USER_IDS = STAFF;
    const { ownership, valuation, outputs } = await build(CUSTOMER);
    expect(ownership.status).toBe("matched");
    expect(ownership.ownerNamesWithheld).toBe(true);
    expect(ownership.owners.map(o => o.ownerName)).toEqual(["Owner 1", "Owner 2", "Owner 3"]);
    expect(ownership.owners.map(o => o.decimal)).toEqual([0.8125, 0.125, 0.0625]);
    expect(ownership.owners.every(o => o.inCareOf === null && o.mineralAccountNumber === null)).toBe(true);
    expect(valuation.status).toBe("valued");
    expect(valuation.owners.map(o => o.ownerName)).toEqual(["Owner 1", "Owner 2", "Owner 3"]);
    expect(outputs.length).toBe(9);
    for (const o of outputs) expect(leaks(o.text), `${o.name} leaks a sentinel`).toBe(false);
    // The owner table is still printed, under labels, with decimals.
    const runPdf = outputs.find(o => o.name.startsWith("run report"))!.text;
    expect(runPdf).toContain("Owner 1");
    expect(runPdf.replace(/\s+/g, "")).toContain("0.8125");
  }, 60000);

  it("internal staff: the same outputs carry the owner names (the feature still works for staff)", async () => {
    process.env.MFAI_INTERNAL_USER_IDS = STAFF;
    const { ownership, outputs } = await build(STAFF);
    expect(ownership.ownerNamesWithheld).toBe(false);
    expect(ownership.owners.map(o => o.ownerName).sort()).toEqual([...SENTINEL_OWNERS].sort());
    for (const name of ["ownership load (JSON)", "deal model (?format=json)", "Decision Record PDF (text)", "acquisition report PDF (text)", "run report ownership page PDF (text)"])
      expect(leaks(outputs.find(o => o.name === name)!.text), `${name} should show staff the owners`).toBe(true);
  }, 60000);

  it("fails closed: with MFAI_INTERNAL_USER_IDS unset nobody sees names", async () => {
    delete process.env.MFAI_INTERNAL_USER_IDS;
    const { ownership } = await build(STAFF);
    expect(ownership.ownerNamesWithheld).toBe(true);
    expect(leaks(JSON.stringify(ownership))).toBe(false);
  });
});

describe("redactLeaseOwnership", () => {
  it("labels the same owner identically across tracts and keeps tract and owner lists consistent", async () => {
    const rows = [...ROLL_ROWS, { ...ROLL_ROWS[0], cad_lease_number: "TST2", source_row: 9, owner_name: " sentinel-owner-7f3a ", market_value: 500 }];
    const raw = await loadLeaseOwnership({ client: fakeServiceClient({ mineral_roll_imports: [ROLL_IMPORT], mineral_roll_interests: rows }) as never, viewer: { userId: STAFF, internal: true } }, ROLL_LEASE);
    const r = redactLeaseOwnership(raw, { userId: CUSTOMER, internal: false });
    expect(r.tracts.length).toBe(2);
    const byRow = new Map(r.owners.map(o => [o.sourceRow, o.ownerName]));
    expect(byRow.get(2)).toBe(byRow.get(9));
    expect(new Set(r.owners.map(o => o.ownerName)).size).toBe(3);
    for (const t of r.tracts) for (const o of t.owners) expect(r.owners).toContain(o);
    expect(leaks(JSON.stringify(r))).toBe(false);
    // Deterministic: the same input gives the same labels.
    expect(redactLeaseOwnership(raw, { userId: CUSTOMER, internal: false }).owners.map(o => o.ownerName)).toEqual(r.owners.map(o => o.ownerName));
    // The input is not mutated (a staff copy stays intact).
    expect(raw.owners.some(o => o.ownerName.includes("SENTINEL"))).toBe(true);
  });
});
