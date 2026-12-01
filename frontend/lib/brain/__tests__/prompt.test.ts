import { describe, expect, it } from "vitest";
import { systemPrompt, toolCategories } from "../investigate";
import { TOOLS } from "../tools";

describe("the investigator's system prompt", () => {
  const p = systemPrompt(40);
  it("lists every registered tool once, by category", () => {
    const listed = toolCategories().flatMap(c => c.tools);
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual(TOOLS.map(t => t.spec.name).sort());
    for (const t of ["Wells, completions, production and bulk history", "Regional geology and published studies", "Digital logs and petrophysics", "Scanned and indexed logs", "Reservoir engineering and economics", "Reasoning record"]) expect(p).toContain(t);
    for (const t of TOOLS) expect(p).toContain(t.spec.name);
  });
  it("covers the whole investigation", () => {
    for (const topic of [/Understand the objective/, /Locating evidence/, /Penetrated formations/, /Historical completion intervals/, /Evidence of hydrocarbons: potential tests .*shows, production history, log-derived/,
      /Reservoir rock quality: .*logs.*core, and published calibrations/, /Overlooked pay/, /Selecting calculations: .*only when its inputs are in the evidence/, /Volumes and recovery, where the evidence supports them/,
      /Development potential and economic screening/, /at least two competing interpretations/, /targeted data request \(record_gap\)/, /Recommendation: pursue, investigate further, or reject/, /partial assessment/])
      expect(p).toMatch(topic);
  });
  it("labels regional maps as estimates, analogs as analogs and estimates as never reserves", () => {
    expect(p).toMatch(/regional map is an estimate for the location/);
    expect(p).toMatch(/published value from another field or a region is an analog/);
    expect(p).toMatch(/Estimates are never reserves/);
  });
  it("leaves the sequence to the model and names no field or provider", () => {
    expect(p).toMatch(/There is no fixed order/);
    expect(p).not.toMatch(/Method for/);
    expect(p).not.toMatch(/Seminole|Wasson|Levelland|Slaughter|\bODC\b|anthropic|openai|claude|gpt/i);
  });
});
