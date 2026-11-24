/**
 * Run the reasoning engine on one question against live independent sources.
 *
 *   tsx --env-file=.env.local scripts/investigate.ts <outDir> "<question>" [--max-turns N]
 *
 * The reasoning model is chosen by configuration (see lib/brain/inference/from-env.ts):
 * MINERALFLOW_MODEL_PROVIDER = self-hosted | openai | anthropic, MINERALFLOW_MODEL,
 * and for self-hosted MINERALFLOW_MODEL_BASE_URL. The Supabase service credentials
 * are needed for the TRRC well index.
 *
 * Writes, and rewrites after every turn: state.json (conversation in MineralFlow's
 * own form plus the ledger). At the end: ledger.json and audit.md. Every retrieved
 * document is kept in outDir/documents, named by SHA-256.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { auditMarkdown } from "../lib/brain/audit";
import { reasoningModelFromEnv } from "../lib/brain/inference/from-env";
import { investigate } from "../lib/brain/investigate";
import { countyWellAssociations, liveAdapters, serviceClient } from "../lib/geology/discovery/live-adapters";

async function main() {
  const [outDir, question, ...rest] = process.argv.slice(2);
  if (!outDir || !question) throw Error('usage: investigate.ts <outDir> "<question>" [--max-turns N]');
  const maxTurns = rest.includes("--max-turns") ? Number(rest[rest.indexOf("--max-turns") + 1]) : 40;
  mkdirSync(outDir, { recursive: true });
  const model = reasoningModelFromEnv();
  const db = serviceClient();
  const live = liveAdapters({ outDir, log: line => process.stdout.write(`    ${line}\n`) });
  const started = new Date().toISOString();
  console.log(`Reasoning model: ${model.provider}/${model.id}`);
  const result = await investigate({
    question, maxTurns, model,
    adapters: { ...live, wellIndex: county => countyWellAssociations(db, county) },
    onEvent: line => process.stdout.write(`${line}\n`),
    onTurn: s => writeFileSync(path.join(outDir, "state.json"), JSON.stringify({ question, model: `${model.provider}/${model.id}`, started, turn: s.turn, conversation: s.conversation, ...s.ledger.toJSON() }, null, 2)),
  });
  writeFileSync(path.join(outDir, "ledger.json"), JSON.stringify({ question, started, finished: new Date().toISOString(), status: result.status, model: result.model, turns: result.turns, usage: result.usage, conversation: result.conversation, ...result.ledger.toJSON() }, null, 2));
  writeFileSync(path.join(outDir, "audit.md"), auditMarkdown(result));
  console.log(`\n${result.status} after ${result.turns} turns; ${result.ledger.evidence.size} evidence items. Audit: ${path.join(outDir, "audit.md")}`);
  if (result.ledger.finding) console.log(`\nFinding: ${result.ledger.finding.finding}`);
}

main().catch(e => { console.error(e); process.exit(1); });
