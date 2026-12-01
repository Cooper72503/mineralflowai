/** The investigation's audit trail as a readable document: finding, citations, evidence register, reasoning, gaps and the full sequence of steps. */
import type { InvestigationResult } from "./investigate";
import { COMPONENT_LABEL, type Entry, type EvidenceItem } from "./ledger";

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n+/g, " ");
const brief = (v: unknown, n = 220) => { const s = typeof v === "string" ? v : JSON.stringify(v); return s.length > n ? `${s.slice(0, n)}…` : s; };

export function auditMarkdown(r: InvestigationResult): string {
  const L = r.ledger, f = L.finding, ev = [...L.evidence.values()];
  const of = <T extends Entry["type"]>(t: T) => L.entries.filter((e): e is Extract<Entry, { type: T }> => e.type === t);
  const question = of("question")[0]?.text ?? "";
  const lines: string[] = [`# Investigation audit`, "", `**Question.** ${question}`, "", `**Outcome.** ${r.status} after ${r.turns} model turns (${r.model}). Evidence items: ${ev.length}. Tokens: ${r.usage.inputTokens.toLocaleString("en-US")} input, ${r.usage.outputTokens.toLocaleString("en-US")} output, ${r.usage.cachedInputTokens.toLocaleString("en-US")} served from cache.`, ""];

  if (f) {
    lines.push("## Finding", "", f.finding, "", "### Claims, their basis and their evidence", "", "Basis: reported = operator-filed record or index; published = verified study; calculated = MineralFlow calculation; measured = direct measurement; inferred = interpretation (reasoning stated).", "");
    f.claims.forEach((c, i) => lines.push(`${i + 1}. ${c.basis}, ${c.scope}${c.standing ? `, ${c.standing}` : ""}${c.hypothesis ? ` (${c.hypothesis})` : ""}: ${c.statement}${c.quantities.length ? ` — bound values: ${c.quantities.map(q => `${q.evidence} ${q.path} = ${q.value} ${q.unit}`).join("; ")}` : ""} — evidence ${c.evidence.map(id => `[${id}]`).join(" ")}${c.reasoning ? ` — reasoning: ${c.reasoning}` : ""}`));
    if (f.recommendation) lines.push("", `**Recommendation: ${f.recommendation.replace(/_/g, " ")}.** ${f.recommendationReasoning ?? ""}${f.recommendationClaims?.length ? ` (rests on claims ${f.recommendationClaims.join(", ")})` : ""}`, ...(f.nextSteps?.length ? ["", "**Next steps**", "", ...f.nextSteps.map(x => `- ${x}`)] : []));
    if (f.assessment) lines.push("", `### Assessment coverage: ${f.assessment.coverage === "complete" ? "complete reservoir assessment" : "partial assessment"}`, "",
      f.assessment.coverage === "complete" ? "Every component was completed on cited evidence." : "Not every component was completed; the finding covers only what is marked completed.", "",
      "| Component | Status | Evidence | Note |", "|---|---|---|---|", ...f.assessment.components.map(c => `| ${cell(COMPONENT_LABEL[c.component] ?? c.component)} | ${c.status.replace(/_/g, " ")} | ${c.evidence.map(id => `[${id}]`).join(" ") || "—"} | ${cell(c.note || "—")} |`));
    else lines.push("", "### Assessment coverage: not stated", "", "This finding predates assessment-coverage statements; treat it as a partial assessment.");
    lines.push("", `**Uncertainty.** ${f.uncertainty}`, "", "**Limitations**", "", ...f.limitations.map(x => `- ${x}`), "", "**Further research**", "", ...f.furtherResearch.map(x => `- ${x}`), "");
  } else lines.push("## Finding", "", "No finding was accepted.", "");

  const rejected = of("conclusion_rejected");
  if (rejected.length) lines.push("## Conclusions rejected by the evidence gates", "", ...rejected.flatMap((r2, i) => [`Attempt ${i + 1}:`, ...r2.problems.map(p => `- ${p}`), ""]));

  const hyp = of("hypothesis"), upd = of("hypothesis_update");
  if (hyp.length) lines.push("## Hypotheses", "", ...hyp.map(h => { const u = upd.filter(x => x.id === h.id).at(-1); return `- **${h.id}** ${h.statement} _Test:_ ${h.test} → ${u ? `**${u.status}** (${u.evidence.map(id => `[${id}]`).join(" ")}): ${u.reason}` : "not resolved"}`; }), "");
  const gaps = of("gap");
  if (gaps.length) lines.push("## Evidence gaps", "", ...gaps.map(g => `- **${g.missing}.** Needed for: ${g.why}${g.toolsTried?.length ? ` Tools tried: ${g.toolsTried.join(", ")}.` : ""} Alternatives tried: ${g.alternatives} Effect: ${g.effect}`), "");
  const requests = gaps.flatMap(g => (g.request ? [g.request] : []));
  if (requests.length) lines.push("## Data requests", "", "| Item | From | Why | Would change |", "|---|---|---|---|", ...requests.map(d => `| ${cell(d.item)} | ${cell(d.from)} | ${cell(d.why)} | ${cell(d.wouldChange)} |`), "");
  const declined = of("step_declined");
  if (declined.length) lines.push("## Steps declined", "", ...declined.map(d => `- **${d.step}**: ${d.reason}`), "");
  const con = of("contradiction");
  if (con.length) lines.push("## Contradictions", "", ...con.map(c => `- ${c.evidence.map(id => `[${id}]`).join(" ")} ${c.description} Resolution: ${c.resolution}`), "");

  lines.push("## Evidence register", "", "| Id | Kind | Source | Scope | Summary | Assessment |", "|---|---|---|---|---|---|");
  for (const e of ev) lines.push(`| ${e.id} | ${e.kind}${e.comparisonOnly ? " (comparison only)" : ""} | ${cell(sourceCell(e))} | ${e.scope.level}: ${cell(e.scope.subject)} | ${cell(e.summary)}${e.derivedFrom?.length ? ` (from ${e.derivedFrom.join(", ")})` : ""} | ${e.assessment ? cell(`relevance ${e.assessment.relevance}, reliability ${e.assessment.reliability}: ${e.assessment.reason}`) : "—"} |`);
  lines.push("", "## Sequence of steps", "");
  for (const e of L.entries) {
    if (e.type === "reasoning") lines.push(`${e.seq}. _Reasoning (summary):_ ${brief(e.text, 600)}`);
    else if (e.type === "model_text") lines.push(`${e.seq}. _Stated:_ ${brief(e.text, 600)}`);
    else if (e.type === "tool_call") lines.push(`${e.seq}. Called \`${e.tool}\` ${brief(e.input, 200)}`);
    else if (e.type === "tool_result") lines.push(`${e.seq}. ${e.ok ? "Result" : "Error"} from \`${e.tool}\`${e.evidence.length ? ` → ${e.evidence.join(", ")}` : ""}${e.ok ? "" : `: ${brief(e.note, 300)}`}`);
    else if (e.type === "stopped") lines.push(`${e.seq}. Stopped: ${e.reason}`);
    else if (e.type === "question") lines.push(`${e.seq}. Question received.`);
    else lines.push(`${e.seq}. Recorded ${e.type.replace(/_/g, " ")}.`);
  }
  return `${lines.join("\n")}\n`;
}

function sourceCell(e: EvidenceItem): string {
  const parts = [e.source.label, e.source.locator, e.source.url, e.source.sha256 ? `sha256 ${e.source.sha256.slice(0, 12)}…` : undefined].filter(Boolean);
  return parts.join("; ");
}
