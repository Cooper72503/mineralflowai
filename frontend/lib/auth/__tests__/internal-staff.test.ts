import { describe, expect, it } from "vitest";
import { internalStaffIds, isInternalStaff } from "../internal-staff";

const STAFF = "5f0c6d1e-8b7a-4c3d-9e2f-1a2b3c4d5e6f";
const OTHER = "0b9a8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d";

describe("isInternalStaff", () => {
  it("fails closed when MFAI_INTERNAL_USER_IDS is unset or empty", () => {
    expect(isInternalStaff(STAFF, {})).toBe(false);
    expect(isInternalStaff(STAFF, { MFAI_INTERNAL_USER_IDS: "" })).toBe(false);
    expect(isInternalStaff(STAFF, { MFAI_INTERNAL_USER_IDS: "  ,  " })).toBe(false);
  });
  it("accepts only listed UUIDs, case- and space-insensitively", () => {
    const env = { MFAI_INTERNAL_USER_IDS: ` ${STAFF.toUpperCase()} , not-a-uuid ` };
    expect(isInternalStaff(STAFF, env)).toBe(true);
    expect(isInternalStaff(OTHER, env)).toBe(false);
    expect([...internalStaffIds(env)]).toEqual([STAFF]);
  });
  it("never treats a missing or malformed user id as staff", () => {
    const env = { MFAI_INTERNAL_USER_IDS: STAFF };
    expect(isInternalStaff(null, env)).toBe(false);
    expect(isInternalStaff(undefined, env)).toBe(false);
    expect(isInternalStaff("", env)).toBe(false);
    expect(isInternalStaff(`${STAFF},${OTHER}`, env)).toBe(false);
  });
  it("reads the environment at call time (no value is baked in)", () => {
    const before = process.env.MFAI_INTERNAL_USER_IDS;
    try {
      delete process.env.MFAI_INTERNAL_USER_IDS;
      expect(isInternalStaff(STAFF)).toBe(false);
      process.env.MFAI_INTERNAL_USER_IDS = STAFF;
      expect(isInternalStaff(STAFF)).toBe(true);
    } finally {
      if (before === undefined) delete process.env.MFAI_INTERNAL_USER_IDS; else process.env.MFAI_INTERNAL_USER_IDS = before;
    }
  });
});
