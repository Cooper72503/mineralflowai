import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { normalizeDistrict, normalizeLease, questionFor, REQUEST_KINDS, subjectApi, subjectRequest, titleFor } from "../requests";

const objective = "Is there uncompleted pay worth a recompletion, and what would confirm it?";

describe("API, lease and location requests with an objective", () => {
  it("validates and builds an API request", () => {
    const r = subjectRequest({ kind: "api", api: "42-165-00002", objective });
    expect(r).toMatchObject({ ok: true, request: { kind: "api", api10: "4216500002", objective } });
    expect(r.ok && r.title).toBe(`Well 42-165-00002 · ${objective}`);
    expect(r.ok && subjectApi(r.request)).toBe("4216500002");
    expect(subjectRequest({ kind: "api", api: "12345", objective })).toMatchObject({ ok: false, error: expect.stringMatching(/Texas API number/) });
    expect(subjectRequest({ kind: "api", api: "4216500002", objective: "  short " })).toMatchObject({ ok: false, error: expect.stringMatching(/Describe the objective/) });
  });
  it("normalizes RRC districts and lease numbers, and requires oil or gas", () => {
    expect(["8a", "08", "8", "6e", "District 7C", "11", "8B"].map(normalizeDistrict)).toEqual(["8A", "08", "08", "6E", "7C", null, null]);
    expect(["60509", "060509", "1234567", "12a"].map(normalizeLease)).toEqual(["60509", "60509", null, null]);
    const r = subjectRequest({ kind: "lease", district: "8a", lease: "60509", leaseType: "oil", objective });
    expect(r).toMatchObject({ ok: true, request: { kind: "lease", district: "8A", lease: "60509", leaseType: "oil" } });
    expect(r.ok && r.title).toMatch(/^Oil lease 8A-60509 · /);
    expect(subjectRequest({ kind: "lease", district: "8A", lease: "60509", leaseType: "water", objective })).toMatchObject({ ok: false, error: expect.stringMatching(/oil lease or a gas well ID/) });
    expect(subjectRequest({ kind: "lease", district: "12", lease: "60509", leaseType: "oil", objective })).toMatchObject({ ok: false, error: expect.stringMatching(/RRC district/) });
  });
  it("accepts a Texas location with a radius up to five miles", () => {
    const r = subjectRequest({ kind: "location", lat: 32.7123456, lng: -102.6543219, radiusMiles: 1.5, objective });
    expect(r).toMatchObject({ ok: true, request: { kind: "location", lat: 32.712346, lng: -102.654322, radiusMiles: 1.5 } });
    expect(r.ok && r.title).toMatch(/^32\.71235, -102\.65432 · 1\.5 mi · /);
    expect(subjectRequest({ kind: "location", lat: 40, lng: -102, radiusMiles: 1, objective }).ok).toBe(false);
    expect(subjectRequest({ kind: "location", lat: 32.7, lng: -102.6, radiusMiles: 25, objective })).toMatchObject({ ok: false, error: expect.stringMatching(/radius between 0\.1 and 5/) });
  });
  it("gives the model the subject and the objective as a request, not evidence, with no fixed sequence", () => {
    const lease = subjectRequest({ kind: "lease", district: "8A", lease: "60509", leaseType: "gas", objective });
    const q = questionFor(lease.ok ? lease.request : (null as never));
    expect(q).toMatch(/District 8A gas well ID 60509[\s\S]*competing interpretations[\s\S]*targeted data requests[\s\S]*assessment components[\s\S]*never call an estimate reserves[\s\S]*objective \(what to answer; a request, not evidence\): Is there uncompleted pay/);
    const loc = subjectRequest({ kind: "location", lat: 32.7, lng: -102.6, radiusMiles: 2, objective });
    expect(questionFor(loc.ok ? { ...loc.request, logs: [{ sha256: "a".repeat(64), name: "w.las", path: "u/w.las", bytes: 1 }] } : (null as never))).toMatch(/within 2 miles of latitude 32\.7, longitude -102\.6[\s\S]*w\.las[\s\S]*evaluate_log_interval/);
  });
  it("keeps the earlier kinds' titles, including the field form", () => {
    expect(titleFor({ kind: "field", field: "O D C (SAN ANDRES)", county: "GAINES" })).toBe("O D C (SAN ANDRES) · Gaines County");
    expect(titleFor({ kind: "discover", county: "GAINES COUNTY", field: "O D C (SAN ANDRES)", formation: "San Andres" })).toBe("Opportunities · O D C (SAN ANDRES), Gaines County · San Andres");
    expect(titleFor({ kind: "well", api10: "4216500002" })).toBe("Well 42-165-00002");
    expect(titleFor({ kind: "api", api10: "4216500002", objective: "x".repeat(400) }).length).toBeLessThanOrEqual(200);
  });
  it("matches the kinds migration 047 allows, and keeps the API route's kinds in step", () => {
    const sql = readFileSync(path.join(__dirname, "../../../../supabase/migrations/047_brain_request_kinds.sql"), "utf8");
    for (const k of REQUEST_KINDS) expect(sql).toContain(`'${k}'`);
    const route = readFileSync(path.join(__dirname, "../../../app/api/brain/investigations/route.ts"), "utf8");
    expect(route).toContain(`z.enum([${REQUEST_KINDS.map(k => `"${k}"`).join(", ")}])`);
    // the largest request a user can make fits the queue's 6,000-character limit
    const big = { kind: "location", lat: 32.712346, lng: -102.654322, radiusMiles: 4.99, objective: "x".repeat(1500), logs: Array.from({ length: 10 }, (_, k) => ({ sha256: "a".repeat(64), name: `${"n".repeat(116)}${k}.las`, path: `${"u".repeat(36)}/${"a".repeat(64)}.las`, bytes: 1e9 })) };
    expect(JSON.stringify(big).length).toBeLessThan(6000);
  });
});
