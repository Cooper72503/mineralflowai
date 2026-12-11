/**
 * AC6 against a real database (Phase 0 P0-A): the synthetic sentinel roll is loaded into a disposable PostgreSQL
 * database built by supabase/tests/rls-harness.mjs (every migration, 067 included), and the app's own loader reads it.
 *  - Through a signed-in customer's connection the database refuses the read (permission denied), and the loader
 *    reports ownership as unavailable: a user-scoped client can never be mistaken for "no owners".
 *  - Through the service-role connection (the server-only reader) the loader gets the real rows; for a customer
 *    every customer-facing output is free of sentinels (names, numbers, acres, market values), for internal staff
 *    every field is shown.
 * Runs when RLS_PG_URL (a local, disposable PostgreSQL server) or PGLITE_PATH is set; skipped otherwise.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openRlsDatabase } from "../../../../../supabase/tests/rls-harness.mjs";
import { pgliteClient } from "../../../../../supabase/tests/pglite-client.mjs";
import { loadLeaseOwnership } from "../mineral-roll";
import { valueLeaseInterests } from "../interest-value";
import { customerOutputs, DECK, leaks, numericLeaks, ROLL_IMPORT, ROLL_LEASE, ROLL_ROWS, SENTINEL_ACRES, SENTINEL_MARKET, SENTINEL_OWNERS, SERIES } from "./sentinel-fixture";

const CUSTOMER = "0d6f3c1a-5b2e-4f7a-9c8d-1e2f3a4b5c6d";
const STAFF = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const enabled = !!(process.env.RLS_PG_URL || process.env.PGLITE_PATH);

type Session = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
type Harness = { admin: (sql: string, params?: unknown[]) => Promise<unknown>; asUser: <T>(uid: string, fn: (db: Session) => Promise<T>) => Promise<T>;
  asService: <T>(fn: (db: Session) => Promise<T>) => Promise<T>; close: () => Promise<void>; backend: string };

describe.skipIf(!enabled)("owner PII against the database (harness)", () => {
  let h: Harness;
  const saved = process.env.MFAI_INTERNAL_USER_IDS;
  beforeAll(async () => {
    h = await openRlsDatabase();
    await h.admin(`insert into auth.users (id, email) values ($1, 'customer@example.invalid'), ($2, 'staff@example.invalid')`, [CUSTOMER, STAFF]);
    const imp = ROLL_IMPORT;
    await h.admin(`insert into mineral_roll_imports (id, county, tax_year, source_file_name, source_sha256, interest_type_basis, status, row_count) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [imp.id, imp.county, imp.tax_year, imp.source_file_name, imp.source_sha256, imp.interest_type_basis, imp.status, imp.row_count]);
    for (const r of ROLL_ROWS) {
      const cols = Object.keys(r);
      await h.admin(`insert into mineral_roll_interests (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")})`, cols.map(c => (r as Record<string, unknown>)[c]));
    }
    process.env.MFAI_INTERNAL_USER_IDS = STAFF;
  }, 120000);
  afterAll(async () => {
    if (saved === undefined) delete process.env.MFAI_INTERNAL_USER_IDS; else process.env.MFAI_INTERNAL_USER_IDS = saved;
    await h?.close();
  });

  it("a signed-in customer's own client is refused by the database, and the loader says unavailable", async () => {
    const ownership = await h.asUser(CUSTOMER, db => loadLeaseOwnership({ client: pgliteClient(db) as never, viewer: { userId: CUSTOMER, internal: false } }, ROLL_LEASE));
    expect(ownership.status).toBe("unavailable");
    expect(ownership.reason).toMatch(/permission denied/);
    expect(ownership.owners).toEqual([]);
    expect(leaks(JSON.stringify(ownership))).toBe(false);
    // Even a reader marked internal cannot read through a user-scoped client.
    const staffViaUser = await h.asUser(STAFF, db => loadLeaseOwnership({ client: pgliteClient(db) as never, viewer: { userId: STAFF, internal: true } }, ROLL_LEASE));
    expect(staffViaUser.status).toBe("unavailable");
  });

  it("the service-role reader gets the rows; a customer's outputs carry no sentinel", async () => {
    const ownership = await h.asService(db => loadLeaseOwnership({ client: pgliteClient(db) as never, viewer: { userId: CUSTOMER, internal: false } }, ROLL_LEASE));
    expect(ownership.status).toBe("matched");
    expect(ownership.owners.length).toBe(3);
    expect(ownership.owners.map(o => o.ownerName)).toEqual(["Owner 1", "Owner 2", "Owner 3"]);
    const { outputs } = await customerOutputs(ownership, valueLeaseInterests(ownership, SERIES, DECK, 1));
    for (const o of outputs) {
      expect(leaks(o.text), `${o.name} leaks a sentinel`).toBe(false);
      expect(numericLeaks(o.text), `${o.name} leaks acres / market value`).toEqual([]);
    }
  }, 60000);

  it("internal staff see the owners through the same path", async () => {
    const ownership = await h.asService(db => loadLeaseOwnership({ client: pgliteClient(db) as never, viewer: { userId: STAFF, internal: true } }, ROLL_LEASE));
    expect(ownership.owners.map(o => o.ownerName).sort()).toEqual([...SENTINEL_OWNERS].sort());
    expect(ownership.owners.map(o => o.acres).sort()).toEqual([...SENTINEL_ACRES].sort());
    expect(ownership.owners.map(o => o.marketValue).sort()).toEqual([...SENTINEL_MARKET].sort());
    expect(leaks(JSON.stringify(ownership))).toBe(true);
  });
});
