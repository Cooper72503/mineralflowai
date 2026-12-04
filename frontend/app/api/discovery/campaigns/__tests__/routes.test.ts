import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const { getUser, rpc, from } = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/supabase/from-route-request", () => ({ createSupabaseFromRouteRequest: async () => ({ auth: { getUser }, rpc, from }) }));
import { GET as LIST, POST } from "../route";
import { GET } from "../[id]/route";

const body = { requestKey: "00000000-0000-4000-8000-000000000001", query: "Find overlooked conventional oil opportunities in Fisher County." };
const req = (b: unknown = body) => new NextRequest("https://example.test/api/discovery/campaigns", { method: "POST", body: JSON.stringify(b) });
/** A query builder that records its filters and resolves to `result`. */
function builder(result: unknown, filters: unknown[][]) {
  const q: any = { select: () => q, eq: (k: string, v: unknown) => { filters.push([k, v]); return q; }, in: (k: string, v: unknown) => { filters.push([k, v]); return q; }, order: () => q, limit: () => q,
    maybeSingle: async () => result, then: (r: (x: unknown) => unknown) => Promise.resolve(result).then(r) };
  return q;
}
beforeEach(() => {
  vi.clearAllMocks();
  process.env.DISCOVERY_CAMPAIGNS_ENABLED = "true";
  getUser.mockResolvedValue({ data: { user: { id: "owner" } }, error: null });
  rpc.mockResolvedValue({ data: "campaign-id", error: null });
});

describe("discovery campaign routes", () => {
  it("rejects unauthenticated requests and honours the deployment-wide switch", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect((await POST(req())).status).toBe(401);
    getUser.mockResolvedValue({ data: { user: { id: "owner" } }, error: null });
    process.env.DISCOVERY_CAMPAIGNS_ENABLED = "false";
    expect((await POST(req())).status).toBe(503);
    expect(rpc).not.toHaveBeenCalled();
    from.mockImplementation(() => builder({ data: [], error: null }, []));
    expect(await (await LIST(new NextRequest("https://example.test/api/discovery/campaigns"))).json()).toMatchObject({ enabled: false, operator: false });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("leaves access to the per-account grant when the deployment has no switch set", async () => {
    delete process.env.DISCOVERY_CAMPAIGNS_ENABLED;
    expect((await POST(req())).status).toBe(202);
    from.mockImplementation(() => builder({ data: [], error: null }, []));
    rpc.mockResolvedValue({ data: false, error: null });
    expect(await (await LIST(new NextRequest("https://example.test/api/discovery/campaigns"))).json()).toMatchObject({ enabled: true, operator: false });
    expect(rpc).toHaveBeenLastCalledWith("discovery_access");
    // Migration 050 not applied: the access function is missing, so the account is not granted.
    rpc.mockResolvedValue({ data: null, error: { message: "function public.discovery_access() does not exist" } });
    expect(await (await LIST(new NextRequest("https://example.test/api/discovery/campaigns"))).json()).toMatchObject({ operator: false });
  });

  it("parses on the server and queues the spec under the signed-in owner", async () => {
    const r = await POST(req());
    expect(r.status).toBe(202);
    expect(rpc).toHaveBeenCalledWith("enqueue_discovery_campaign", { p_key: body.requestKey, p_query: body.query, p_spec: expect.objectContaining({ area: { kind: "county", counties: ["FISHER"] }, conventional: true, hydrocarbon: "oil", limits: { candidates: 25, deepInvestigations: 3, budgetUsd: 15 } }) });
  });

  it("asks for an area when a well-level request names none, and queues nothing", async () => {
    const r = await POST(req({ ...body, query: "Identify plugged wells that penetrated productive formations that were never completed." }));
    expect(r.status).toBe(400);
    const j = await r.json();
    expect(j.reason).toBe("needs_area");
    expect(j.error).toMatch(/Choose an area/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("accepts a drawn area and rejects one outside the schema", async () => {
    const circle = { kind: "circle", lat: 32.7, lng: -100.3, radiusMiles: 5 };
    expect((await POST(req({ ...body, query: "Identify Devonian redevelopment opportunities within this geographic area.", mapArea: circle }))).status).toBe(202);
    expect(rpc.mock.calls.at(-1)![1].p_spec.area).toEqual(circle);
    expect((await POST(req({ ...body, mapArea: { kind: "circle", lat: 32.7, lng: -100.3, radiusMiles: 80 } }))).status).toBe(400);
  });

  it("maps database refusals to clear statuses", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Discovery campaigns are not enabled for this account" } });
    expect((await POST(req())).status).toBe(403);
    rpc.mockResolvedValue({ data: null, error: { message: "A campaign is already in progress; wait for it to finish" } });
    expect((await POST(req())).status).toBe(409);
  });

  it("reads campaigns and candidates filtered by the owner", async () => {
    const filters: unknown[][] = [];
    from.mockImplementation((t: string) => builder(t === "discovery_campaigns" ? { data: { id: "11111111-1111-1111-1111-111111111111" }, error: null } : t === "discovery_candidates" ? { data: [{ id: "k", investigation_id: "22222222-2222-2222-2222-222222222222" }], error: null } : { data: [{ id: "22222222-2222-2222-2222-222222222222", status: "running" }], error: null }, filters));
    const r = await GET(new NextRequest("https://example.test/api/discovery/campaigns/11111111-1111-1111-1111-111111111111"), { params: { id: "11111111-1111-1111-1111-111111111111" } });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.data.candidates).toHaveLength(1);
    expect(j.data.investigations[0].status).toBe("running");
    expect(filters.filter(([k, v]) => k === "user_id" && v === "owner")).toHaveLength(3);
    expect((await GET(new NextRequest("https://example.test/x"), { params: { id: "not-a-uuid" } })).status).toBe(400);
    from.mockImplementation(() => builder({ data: null, error: null }, []));
    expect((await GET(new NextRequest("https://example.test/x"), { params: { id: "11111111-1111-1111-1111-111111111111" } })).status).toBe(404);
  });

  it("lists only the owner's campaigns", async () => {
    const filters: unknown[][] = [];
    rpc.mockResolvedValue({ data: true, error: null });
    from.mockImplementation(() => builder({ data: [], error: null }, filters));
    const j = await (await LIST(new NextRequest("https://example.test/api/discovery/campaigns"))).json();
    expect(j).toMatchObject({ enabled: true, operator: true, data: [] });
    expect(filters).toEqual([["user_id", "owner"]]);
  });
});
