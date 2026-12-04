import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { CAMPAIGN_ID, campaignInput } from "@/lib/brain/report/__tests__/campaign-fixture";
const { getUser, from } = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/supabase/from-route-request", () => ({ createSupabaseFromRouteRequest: async () => ({ auth: { getUser }, from }) }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdmin: () => { throw Error("the report routes must never use the service role"); } }));
import { GET as CAMPAIGN } from "../[id]/report/route";
import { GET as CANDIDATE } from "../[id]/candidates/[candidateId]/report/route";

const K1 = "aaaaaaaa-0000-4000-8000-000000000001", K3 = "aaaaaaaa-0000-4000-8000-000000000003";
/** A query builder that records its filters and resolves to `result`. */
function builder(result: unknown, filters: unknown[][]) {
  const q: any = { select: () => q, eq: (k: string, v: unknown) => { filters.push([k, v]); return q; }, in: (k: string, v: unknown) => { filters.push([k, v]); return q; }, order: () => q, limit: () => q,
    maybeSingle: async () => result, then: (r: (x: unknown) => unknown) => Promise.resolve(result).then(r) };
  return q;
}
/** The fixture campaign as stored rows, keyed by table, with the candidate filter applied the way the database would. */
function tables(filters: unknown[][], o: { campaign?: unknown } = {}) {
  const i = campaignInput(), c = i.campaign;
  const campaign = o.campaign !== undefined ? o.campaign : { id: c.id, query: c.query, spec_json: c.spec, status: c.status, phase: c.phase, stage: c.stage, stage0_json: c.stage0, stage1_json: c.stage1, deep_planned: c.deepPlanned, deep_done: c.deepDone, notes_json: c.notes, error_summary: null, created_at: c.createdAt, finished_at: c.finishedAt };
  const candidates = i.candidates.map(k => ({ id: k.id, rank: k.rank, classification: k.classification, deep_status: k.deepStatus, investigation_id: k.investigationId, candidate_json: k.data }));
  const investigations = i.investigations.map(x => ({ id: x.id, kind: x.input!.kind, title: x.title, status: x.status, request_json: x.input!.request, result_json: x.input!.result, model: x.input!.model, cost_usd: x.input!.costUsd, turns: x.input!.turns, started_at: x.input!.startedAt, finished_at: x.input!.finishedAt, outcome: x.outcome, error_summary: null }));
  from.mockImplementation((t: string) => {
    if (t === "discovery_campaigns") return builder({ data: campaign, error: null }, filters);
    if (t === "discovery_candidates") {
      const mine: unknown[][] = [];
      const q = builder(null, mine);
      const pick = () => { const id = mine.find(([k]) => k === "id")?.[1]; filters.push(...mine); return { data: id ? candidates.filter(k => k.id === id) : candidates, error: null }; };
      q.then = (r: (x: unknown) => unknown) => Promise.resolve(pick()).then(r);
      return q;
    }
    return builder({ data: investigations, error: null }, filters);
  });
}
const req = (path: string) => new NextRequest(`https://example.test${path}`);
beforeEach(() => {
  vi.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: "owner" } }, error: null });
});

describe("campaign report route (owner-only)", () => {
  it("rejects unauthenticated and malformed requests before reading anything", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect((await CAMPAIGN(req("/x"), { params: { id: CAMPAIGN_ID } })).status).toBe(401);
    getUser.mockResolvedValue({ data: { user: { id: "owner" } }, error: null });
    expect((await CAMPAIGN(req("/x"), { params: { id: "not-a-uuid" } })).status).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });

  it("reads the campaign, candidates and investigations filtered by the owner and returns the report model", async () => {
    const filters: unknown[][] = [];
    tables(filters);
    const r = await CAMPAIGN(req(`/api/discovery/campaigns/${CAMPAIGN_ID}/report?format=json`), { params: { id: CAMPAIGN_ID } });
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    const { data } = await r.json();
    expect(data.ranking.map((x: { rank: number }) => x.rank)).toEqual([1, 2, 3, 4]);
    expect(data.ranking[2].standing.classification).toBe("research_lead");
    expect(filters.filter(([k, v]) => k === "user_id" && v === "owner")).toHaveLength(3);
  });

  it("does not find another user's campaign", async () => {
    tables([], { campaign: null });
    const r = await CAMPAIGN(req("/x?format=json"), { params: { id: CAMPAIGN_ID } });
    expect(r.status).toBe(404);
  });

  it("returns the PDF as a private attachment", async () => {
    tables([]);
    const r = await CAMPAIGN(req(`/api/discovery/campaigns/${CAMPAIGN_ID}/report`), { params: { id: CAMPAIGN_ID } });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="discovery-campaign-11111111.pdf"');
    expect(Buffer.from(await r.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
  }, 60_000);
});

describe("opportunity report route (owner-only)", () => {
  it("reads only the requested candidate, filtered by the owner", async () => {
    const filters: unknown[][] = [];
    tables(filters);
    const r = await CANDIDATE(req("/x?format=json"), { params: { id: CAMPAIGN_ID, candidateId: K3 } });
    expect(r.status).toBe(200);
    const { data } = await r.json();
    expect(data.id).toBe(K3);
    expect(data.standing.classification).toBe("research_lead");
    expect(filters).toContainEqual(["id", K3]);
    expect(filters.filter(([k, v]) => k === "user_id" && v === "owner")).toHaveLength(3);
  });

  it("rejects bad identifiers and reports a candidate that is not the owner's as not found", async () => {
    expect((await CANDIDATE(req("/x"), { params: { id: CAMPAIGN_ID, candidateId: "nope" } })).status).toBe(400);
    tables([]);
    expect((await CANDIDATE(req("/x?format=json"), { params: { id: CAMPAIGN_ID, candidateId: "bbbbbbbb-0000-4000-8000-000000000009" } })).status).toBe(404);
  });

  it("returns the opportunity PDF", async () => {
    tables([]);
    const r = await CANDIDATE(req("/x"), { params: { id: CAMPAIGN_ID, candidateId: K1 } });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="opportunity-report-aaaaaaaa.pdf"');
    expect(Buffer.from(await r.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
  }, 60_000);
});

describe("report routes never use the service role", () => {
  it("imports only the user's session client", () => {
    const root = join(__dirname, "..");
    for (const f of ["[id]/report/route.ts", "[id]/candidates/[candidateId]/report/route.ts", "../../../../lib/brain/report/campaign-load.ts"]) {
      const src = readFileSync(join(root, f), "utf8");
      expect(src, f).not.toMatch(/supabase\/admin|SERVICE_ROLE|service_role_key/i);
    }
  });
});
