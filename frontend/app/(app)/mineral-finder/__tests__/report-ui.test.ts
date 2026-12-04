import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildOpportunityReport, type OpportunityInput } from "@/lib/brain/report/opportunity";
import { buildCampaignReport, type CampaignReportInput } from "@/lib/brain/report/campaign";
import { CAMPAIGN_ID, campaignInput, emptyCampaignInput, partialCampaignInput } from "@/lib/brain/report/__tests__/campaign-fixture";
vi.mock("@/lib/trrc/use-api-fetch", () => ({ useApiFetch: () => async () => ({ ok: true, json: async () => ({}) }) }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/link", async () => { const { createElement } = await import("react"); return { default: ({ href, children }: { href: string; children: never }) => createElement("a", { href }, children) }; });
// The app compiles JSX for Next.js (classic runtime under vitest): the components expect React in scope.
(globalThis as { React?: unknown }).React = React;

function oppInput(i: CampaignReportInput, rank: number): OpportunityInput {
  const k = i.candidates.find(c => c.rank === rank)!;
  const inv = k.investigationId ? i.investigations.find(x => x.id === k.investigationId) ?? null : null;
  return { campaign: { id: i.campaign.id, query: i.campaign.query, spec: i.campaign.spec }, candidate: k, investigation: inv, preparedAt: i.preparedAt };
}
/** The model as the browser receives it: through JSON, like the route's response. */
const wire = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const opportunity = async (i: CampaignReportInput, rank: number) => {
  const { OpportunityReportBody } = await import("../OpportunityReportView");
  return renderToStaticMarkup(h(OpportunityReportBody, { o: wire(buildOpportunityReport(oppInput(i, rank))) }));
};
const campaign = async (i: CampaignReportInput) => {
  const { CampaignReportBody } = await import("../CampaignReportView");
  return renderToStaticMarkup(h(CampaignReportBody, { m: wire(buildCampaignReport(i)) }));
};
const NO_SALES = /pricing|per month|subscribe|free trial|sign up/i;

describe("opportunity report page (server-rendered markup)", () => {
  it("renders Part I (standing, screening basis, profile, thirteen topics) and Part II (the investigation report)", async () => {
    const html = await opportunity(campaignInput(), 1);
    expect(html).toContain("OPPORTUNITY REPORT");
    expect(html).toContain("PART I");
    expect(html).toContain("PART II");
    expect(html).toContain("Standing and rock-first assessment");
    expect(html).toContain("Screening basis");
    expect(html).toContain("Stage-1 formation profile");
    for (let k = 1; k <= 13; k++) expect(html).toContain(`id="oA${String(k).padStart(2, "0")}"`);
    expect(html).toMatch(/>Supported opportunity</);
    // Evidence classes stay visible on statements and in the reference table.
    for (const label of ["Measured", "Calculated", "Offset analog", "Screening"]) expect(html).toContain(`>${label}<`);
    expect(html).toContain("Every evidence item, with its evidence class");
    expect(html).toContain(`/api/discovery/campaigns/${CAMPAIGN_ID}/candidates/aaaaaaaa-0000-4000-8000-000000000001/report`);
    expect(html).toContain(`/mineral-finder/campaigns/${CAMPAIGN_ID}/report`);
    expect(html).not.toMatch(NO_SALES);
  });

  it("says 'Not established' with the reason when no deep investigation was run", async () => {
    const html = await opportunity(campaignInput(), 2);
    expect(html).toMatch(/>Research lead</);
    expect(html).not.toMatch(/>Supported opportunity</);
    expect(html).toContain("Not established");
    expect(html).toContain("Formation profile not established");
    expect(html).toContain("No deep investigation was run on this candidate");
  });

  it("never describes the stored-as-supported R3 candidate as more than a research lead, even when its investigation says pursue", async () => {
    const html = await opportunity(campaignInput(), 3);
    expect(html).toMatch(/>Research lead</);
    expect(html).not.toMatch(/>Supported opportunity</);
    expect(html).toContain("Stored as a supported opportunity, but its rock is not measured");
    expect(html).toContain("does not raise the candidate");
  });

  it("states a running investigation honestly", async () => {
    const html = await opportunity(partialCampaignInput(), 3);
    expect(html).toContain("No investigation report");
    expect(html).toMatch(/running/i);
    expect(html).not.toMatch(/>Supported opportunity</);
  });
});

describe("campaign report page (server-rendered markup)", () => {
  it("renders the request as parsed, stage counts, the rock-first ranking, groups, findings, methods, gaps and references", async () => {
    const html = await campaign(campaignInput());
    expect(html).toContain("DISCOVERY CAMPAIGN REPORT");
    expect(html).toContain("THE REQUEST AS WRITTEN");
    expect(html).toContain("frobnicate");
    expect(html).toContain("These words were not used to define the campaign.");
    for (const t of ["Request and area", "What each stage found", "Candidates ranked rock first", "Supported opportunities", "Research leads", "Rejected candidates", "Candidate findings", "Methods", "Data gaps and limitations", "Evidence references"]) expect(html).toContain(`<h2>${t}</h2>`);
    expect(html).toContain("There is no weighted score");
    expect(html).toContain("The well is already completed in the formation");
    for (const h4 of ["Discovered", "Rejected", "Calculated", "Could not be established"]) expect(html).toContain(`<h4>${h4}</h4>`);
    expect(html).toContain(`/mineral-finder/campaigns/${CAMPAIGN_ID}/candidates/aaaaaaaa-0000-4000-8000-000000000001`);
    expect(html).toContain(`/api/discovery/campaigns/${CAMPAIGN_ID}/report`);
    expect(html).not.toMatch(NO_SALES);
  });

  it("lists the stored-as-supported R3 candidate only as a research lead", async () => {
    const html = await campaign(campaignInput());
    const supported = html.slice(html.indexOf('id="c04"'), html.indexOf('id="c05"'));
    const leads = html.slice(html.indexOf('id="c05"'), html.indexOf('id="c06"'));
    expect(supported).toContain("1. ");
    expect(supported).not.toContain("4299900008");
    expect(supported).not.toContain("42-999-00008");
    expect(leads).toMatch(/3\. /);
    const ranking = html.slice(html.indexOf('id="c03"'), html.indexOf('id="c04"'));
    const row3 = ranking.slice(ranking.indexOf("<td>3</td>"), ranking.indexOf("<td>4</td>"));
    expect(row3).toContain("<td>Research lead</td>");
    expect(row3).not.toContain("Supported opportunity");
  });

  it("an empty campaign renders honestly: nothing screened, no candidates claimed", async () => {
    const html = await campaign(emptyCampaignInput());
    expect(html).toContain("nothing has been screened");
    expect(html).toContain("No candidate has been assessed yet.");
    expect(html).toContain("Not reached");
    expect(html).not.toMatch(/>Supported opportunity</);
    expect(html).toContain("frobnicate");
  });

  it("a partial campaign says its ranking will change and shows the running investigation", async () => {
    const html = await campaign(partialCampaignInput());
    expect(html).toContain("will change");
    expect(html).toContain("In progress");
    expect(html).toContain("Deep investigation 22222222: is running; its result is not yet available.");
  });
});
