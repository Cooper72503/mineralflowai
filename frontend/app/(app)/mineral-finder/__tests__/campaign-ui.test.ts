import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
vi.mock("@/lib/trrc/use-api-fetch", () => ({ useApiFetch: () => async () => ({ ok: true, json: async () => ({}) }) }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/link", async () => { const { createElement } = await import("react"); return { default: ({ href, children }: { href: string; children: never }) => createElement("a", { href }, children) }; });
// The app compiles JSX for Next.js (classic runtime under vitest): the components expect React in scope.
(globalThis as { React?: unknown }).React = React;
const load = async () => ({ CampaignEntry: (await import("../CampaignEntry")).default, BrainEntry: (await import("../BrainEntry")).default });

describe("discovery campaign entry (server-rendered markup)", () => {
  it("shows how the default request was read, with every word used, and the limits", async () => {
    const { CampaignEntry } = await load();
    const html = renderToStaticMarkup(h(CampaignEntry));
    expect(html).toContain("How the request was read");
    expect(html).toContain("Fisher County");
    expect(html).toContain("conventional (vertical wellbores only)");
    expect(html).toContain("every word was used");
    expect(html).toContain("Confirm and start");
    expect(html).toMatch(/Age, wellbore status and distance find candidates; they never rank them/);
    expect(html).not.toMatch(/pricing|per month|subscribe/i);
  });

  it("leaves the Mineral Finder unchanged until campaigns are known to be enabled for the account", async () => {
    // Campaign access is fetched after mount; the first render (and any deployment without campaigns) shows no campaign tab.
    const { BrainEntry } = await load();
    const html = renderToStaticMarkup(h(BrainEntry, { screening: h("p", null, "pilot screening") }));
    expect(html).not.toContain("Discovery campaign");
    expect(html).toMatch(/aria-selected="true"[^>]*>Discover opportunities</);
    expect(html).toContain("pilot screening");
  });
});

describe("campaign page (server-rendered markup)", () => {
  it("renders stage progress and ranked candidates with tiers, evidence classes and the ranking principle", async () => {
    const { rmSync } = await import("node:fs");
    const { buildFixtureStore } = await import("@/lib/intelligence/discovery/__tests__/fixture-store");
    const { runStage0 } = await import("@/lib/intelligence/discovery/stage0");
    const { runStage1 } = await import("@/lib/intelligence/discovery/stage1");
    const { CampaignBody } = await import("../CampaignView");
    const store = buildFixtureStore();
    try {
      const spec = { query: "Find bypassed pay in Fisher County", area: { kind: "county" as const, counties: ["FISHER"] }, formations: [], opportunityTypes: ["bypassed_pay" as const, "plugged_redevelopment" as const, "marginal_optimization" as const], wellStatuses: [], hydrocarbon: "oil" as const, notUnderstood: [], limits: { candidates: 25, deepInvestigations: 1, budgetUsd: 5 } };
      const s0 = await runStage0(spec, { store });
      const s1 = await runStage1(s0, { profile: null, cost: null });
      const { candidates, ...rest } = s0;
      const row = {
        id: "c", query: spec.query, spec_json: spec, status: "waiting", phase: "deep", stage: "Stage 2: deep investigation 1 of 1 queued", stage0_json: { ...rest, profiled: candidates.length }, stage1_json: { counts: s1.counts, assessed: s1.candidates.length, kept: s1.candidates.length, limitations: s1.limitations, runtimeMs: s1.runtimeMs },
        deep_planned: 1, deep_done: 0, budget_usd: 5, spent_usd: 0, notes_json: [], error_summary: null, created_at: "2026-12-03T00:00:00Z",
        candidates: s1.candidates.map(x => ({ id: x.id, rank: x.rank, opportunity_type: x.opportunityType, formation: x.formation, classification: x.classification, rock_tier: x.assessment!.rock.tier, cost_tier: x.assessment!.cost.tier, economics_status: x.assessment!.economics.status, candidate_json: x, investigation_id: x.rank === 1 ? "inv-1" : null, deep_status: x.rank === 1 ? "queued" : "none" })),
        investigations: [{ id: "inv-1", title: "Well 42-151-99001", status: "queued", stage: "Queued", cost_usd: 0, recommendation: null }],
      };
      const html = renderToStaticMarkup(h(CampaignBody, { row }));
      expect(html).toContain("Stage 0 · Candidates");
      expect(html).toContain("Stage 2 · Deep investigations");
      expect(html).toContain("Candidates, ranked rock first");
      expect(html).toContain("There is no weighted score");
      expect(html).toContain("R3 · hydrocarbons, rock not measured");
      expect(html).toContain("Offset analog");
      expect(html).toContain("Research lead");
      expect(html).toContain("/mineral-finder/investigations/inv-1");
      expect(html).toContain("Marginal-production optimization");
    } finally { rmSync(store.dir, { recursive: true, force: true }); }
  });
});
