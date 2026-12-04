import { describe, expect, it } from "vitest";
import { buildOpportunityReport, opportunityStanding, type OpportunityInput } from "../opportunity";
import { buildCampaignReport, type CampaignReportInput } from "../campaign";
import { CAMPAIGN_ID, campaignInput, emptyCampaignInput, partialCampaignInput } from "./campaign-fixture";

/** The opportunity input of one fixture candidate, as the candidate report route builds it. */
function oppInput(i: CampaignReportInput, rank: number): OpportunityInput {
  const k = i.candidates.find(c => c.rank === rank)!;
  const inv = k.investigationId ? i.investigations.find(x => x.id === k.investigationId) ?? null : null;
  return { campaign: { id: i.campaign.id, query: i.campaign.query, spec: i.campaign.spec }, candidate: k, investigation: inv, preparedAt: i.preparedAt };
}
const all = (o: ReturnType<typeof buildOpportunityReport>) => JSON.stringify(o);

describe("opportunity report model", () => {
  const o = buildOpportunityReport(oppInput(campaignInput(), 1));

  it("frames the candidate with its screening basis, rock-first assessment and stage-1 profile, then the investigation report", () => {
    expect(o.standing.classification).toBe("supported_opportunity");
    expect(o.standing.adjusted).toBeNull();
    expect(o.assessment.map(a => a.factor)).toEqual(["Rock quality", "Development cost", "Economics", "Upside"]);
    expect(o.assessment[0].tier).toMatch(/^R1/);
    expect(o.screening.basis.length).toBeGreaterThan(0);
    for (const s of o.screening.basis) expect(s.basis).toContain("screening");
    expect(o.profile.source).not.toBeNull();
    expect(o.base).not.toBeNull();
    expect(o.base!.sections).toHaveLength(20);
    expect(o.investigation!.status).toBe("complete");
  });

  it("covers the thirteen opportunity topics in order, each with a status and, when unsupported, the reason", () => {
    expect(o.topics.map(t => t.n)).toEqual(Array.from({ length: 13 }, (_, k) => `A${String(k + 1).padStart(2, "0")}`));
    expect(o.topics.map(t => t.key)).toEqual(["overview", "inventory", "structure", "completions", "offsets", "hydrocarbons", "quality", "resource", "development", "economics", "risks", "action", "references"]);
    for (const t of o.topics) {
      expect(["established", "partial", "not_established"]).toContain(t.status);
      if (t.status !== "established") expect(t.reason, t.key).toBeTruthy();
      for (const s of t.statements) expect(s.basis.length, `${t.key}: ${s.text}`).toBeGreaterThan(0);
    }
  });

  it("keeps every statement's evidence class visible and lists every evidence item with its class", () => {
    const classes = new Set(o.topics.flatMap(t => t.statements.flatMap(s => s.basis)));
    for (const b of ["measured", "calculated", "offset_analog"]) expect(classes).toContain(b);
    const evidence = campaignInput().investigations[0].input!.result.ledger.evidence as { id: string }[];
    expect(o.references.filter(r => !r.id.startsWith("S")).map(r => r.id).sort()).toEqual(evidence.map(e => e.id).sort());
    for (const r of o.references) expect(["measured", "calculated", "published_regional", "offset_analog", "hypothesis", "screening", "record"]).toContain(r.basis);
  });

  it("says 'not established' with the reason for every topic when no deep investigation was run", () => {
    const n = buildOpportunityReport(oppInput(campaignInput(), 2));
    expect(n.base).toBeNull();
    expect(n.investigation).toBeNull();
    expect(n.standing.classification).toBe("research_lead");
    const unsupported = n.topics.filter(t => t.status === "not_established");
    expect(unsupported.length).toBeGreaterThan(5);
    for (const t of unsupported) expect(t.reason, t.key).toMatch(/\w/);
    expect(n.topics.find(t => t.key === "economics")!.status).toBe("not_established");
    expect(n.topics.find(t => t.key === "quality")!.status).not.toBe("established");
    expect(n.profile.source).toBeNull();
    if (n.profile.source === null) expect(n.profile.reason).toMatch(/\w/);
  });

  it("states a running or unreadable investigation as such, without inventing its findings", () => {
    const p = partialCampaignInput();
    const r = buildOpportunityReport(oppInput(p, 3));
    expect(r.base).toBeNull();
    expect(r.investigation!.status).toBe("running");
    expect(r.investigation!.statusText).toMatch(/running|in progress/i);
    expect(r.investigation!.recommendation).toBeNull();
  });

  it("never fabricates names: a lease subject is labelled by its number only", () => {
    expect(all(o)).not.toMatch(/\b(et al|et ux|heirs|estate of)\b/i);
  });
});

describe("a candidate without rock evidence is never more than a research lead", () => {
  it("caps the standing rule itself", () => {
    for (const tier of ["R3_hydrocarbons_no_rock", "R4_regional_only", "R5_none"] as const) {
      const s = opportunityStanding({ classification: "supported_opportunity", assessment: { rock: { tier } }, hydrocarbons: true });
      expect(s.classification).toBe("research_lead");
      expect(s.adjusted).toMatch(/rock is not measured/);
    }
    expect(opportunityStanding({ classification: "supported_opportunity", assessment: null, hydrocarbons: true }).classification).toBe("research_lead");
    expect(opportunityStanding({ classification: "supported_opportunity", assessment: { rock: { tier: "R1_measured_subject" } }, hydrocarbons: false }).classification).toBe("research_lead");
    expect(opportunityStanding({ classification: "supported_opportunity", assessment: { rock: { tier: "R1_measured_subject" } }, hydrocarbons: true, against: ["Already completed."] }).classification).toBe("rejected");
  });

  it("describes the stored-as-supported R3 candidate as a research lead, even with a 'pursue' recommendation", () => {
    const o = buildOpportunityReport(oppInput(campaignInput(), 3));
    expect(o.standing.classification).toBe("research_lead");
    expect(o.standing.label).toBe("Research lead");
    expect(o.standing.adjusted).toMatch(/Stored as a supported opportunity, but its rock is not measured/);
    expect(o.investigation!.recommendation!.label).toBe("Pursue");
    const action = o.topics.find(t => t.key === "action")!;
    expect(JSON.stringify(action)).toMatch(/does not raise the candidate's standing/);
    expect(o.topics.find(t => t.key === "quality")!.status).not.toBe("established");
  });

  it("carries the cap into the campaign report's ranking, groups and findings", () => {
    const m = buildCampaignReport(campaignInput());
    const row = m.ranking.find(r => r.rank === 3)!;
    expect(row.standing.classification).toBe("research_lead");
    expect(m.groups.supported_opportunity.items.map(i => i.rank)).toEqual([1]);
    expect(m.groups.research_lead.items.map(i => i.rank)).toEqual([2, 3]);
    expect(m.candidates.find(c => c.rank === 3)!.standing.label).toBe("Research lead");
    expect(m.counts).toMatchObject({ supported: 1, leads: 2, rejected: 1, kept: 4 });
  });
});

describe("campaign report model", () => {
  const m = buildCampaignReport(campaignInput());

  it("states the request as parsed, with the words not understood, and the area", () => {
    expect(m.request.query).toBe(campaignInput().campaign.query);
    expect(m.request.notUnderstood).toEqual(["frobnicate"]);
    expect(m.request.area).toMatch(/32\.7/);
    expect(m.request.rows.map(r => r.label)).toEqual(expect.arrayContaining(["Area", "Formations"]));
    expect(m.sections.map(s => s.n)).toEqual(["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"]);
  });

  it("counts what each stage found, profiled and rejected, and why", () => {
    expect(m.stages.map(s => s.status)).toEqual(["complete", "complete", "complete", "complete"]);
    expect(m.counts.profiled).toBe(4);
    expect(m.rejection).toEqual([{ reason: "The well is already completed in the formation", candidates: 1 }]);
  });

  it("keeps the stored rock-first ranking and links each investigated candidate's report", () => {
    expect(m.ranking.map(r => r.rank)).toEqual([1, 2, 3, 4]);
    expect(m.ranking[0].reportHref).toBe(`/mineral-finder/campaigns/${CAMPAIGN_ID}/candidates/aaaaaaaa-0000-4000-8000-000000000001`);
    expect(m.ranking[0].pdfHref).toBe(`/api/discovery/campaigns/${CAMPAIGN_ID}/candidates/aaaaaaaa-0000-4000-8000-000000000001/report`);
    expect(m.ranking[1].reportHref).toBeNull();
  });

  it("separates per candidate what was discovered, rejected, calculated and could not be established", () => {
    for (const c of m.candidates) expect(c.discovered.length + c.notEstablished.length, `rank ${c.rank}`).toBeGreaterThan(0);
    expect(m.candidates.find(c => c.rank === 4)!.rejected.length).toBeGreaterThan(0);
    for (const s of m.candidates.flatMap(c => c.calculated)) expect(s.basis).toEqual(["calculated"]);
    expect(m.candidates.find(c => c.rank === 2)!.notEstablished.length).toBeGreaterThan(0);
  });

  it("states methods, gaps, limitations and references", () => {
    expect(m.methods.join(" ")).toMatch(/no weighted score/i);
    expect(m.limitations.join(" ")).toMatch(/Synthetic limitation/);
    expect(m.references.length).toBeGreaterThan(2);
    expect(m.evidenceLegend.length).toBeGreaterThanOrEqual(5);
  });

  it("carries no pricing or self-serve copy", () => {
    expect(JSON.stringify(m)).not.toMatch(/pricing|per month|subscribe|free trial|sign up/i);
  });
});

describe("an empty or partial campaign still reports honestly", () => {
  it("a queued campaign states that nothing has been screened and claims no candidates", () => {
    const m = buildCampaignReport(emptyCampaignInput());
    expect(m.status.complete).toBe(false);
    expect(m.status.statement).toMatch(/nothing has been screened/);
    expect(m.stages.every(s => s.status === "not_reached")).toBe(true);
    expect(m.ranking).toEqual([]);
    expect(m.counts).toMatchObject({ kept: 0, supported: 0, leads: 0, rejected: 0, hits: null });
    expect(m.request.notUnderstood).toEqual(["frobnicate"]);
  });

  it("a campaign mid stage 2 says the ranking is as of preparation and marks the running investigation", () => {
    const m = buildCampaignReport(partialCampaignInput());
    expect(m.status.complete).toBe(false);
    expect(m.status.statement).toMatch(/will change/);
    expect(m.stages.find(s => s.status === "in_progress")).toBeTruthy();
    const c3 = m.candidates.find(c => c.rank === 3)!;
    expect(c3.investigation!.status).toMatch(/running/i);
    expect(c3.investigation!.recommendation).toBeNull();
    expect(m.counts.deepDone).toBe(1);
  });
});

describe("report PDFs (synthetic fixtures)", () => {
  it("renders the opportunity report with and without a deep investigation", async () => {
    const { renderOpportunityReport } = await import("../opportunity-pdf");
    const { PDFDocument } = await import("pdf-lib");
    const full = await renderOpportunityReport(buildOpportunityReport(oppInput(campaignInput(), 1)));
    expect(full.subarray(0, 5).toString()).toBe("%PDF-");
    const fullPages = (await PDFDocument.load(full)).getPageCount();
    expect(fullPages).toBeGreaterThan(12);
    const none = await renderOpportunityReport(buildOpportunityReport(oppInput(campaignInput(), 2)));
    expect(none.subarray(0, 5).toString()).toBe("%PDF-");
    const nonePages = (await PDFDocument.load(none)).getPageCount();
    expect(nonePages).toBeGreaterThan(2);
    expect(nonePages).toBeLessThan(fullPages);
    const running = await renderOpportunityReport(buildOpportunityReport(oppInput(partialCampaignInput(), 3)));
    expect(running.subarray(0, 5).toString()).toBe("%PDF-");
  }, 90_000);

  it("renders the campaign report complete, partial and empty", async () => {
    const { renderCampaignReport } = await import("../campaign-pdf");
    const { PDFDocument } = await import("pdf-lib");
    for (const [input, min] of [[campaignInput(), 5], [partialCampaignInput(), 5], [emptyCampaignInput(), 2]] as const) {
      const pdf = await renderCampaignReport(buildCampaignReport(input), { origin: "https://example.test" });
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThanOrEqual(min);
    }
  }, 90_000);
});
