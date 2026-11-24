/**
 * Run the reasoning engine on one question against live independent sources.
 *
 *   tsx --env-file=.env.local scripts/investigate.ts <outDir> "<question>" [--max-turns N]
 *
 * Needs an Anthropic credential (ANTHROPIC_API_KEY, or `ant auth login`) and the
 * Supabase service credentials for the TRRC well index. Writes ledger.json (the
 * full machine-readable trail) and audit.md (the readable audit) to outDir, and
 * every retrieved document to outDir/documents, named by SHA-256.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { auditMarkdown } from "../lib/brain/audit";
import { claudeMessages, investigate } from "../lib/brain/investigate";
import { countyWellAssociations, liveAdapters, serviceClient } from "../lib/geology/discovery/live-adapters";

async function main() {
  const [outDir, question, ...rest] = process.argv.slice(2);
  if (!outDir || !question) throw Error('usage: investigate.ts <outDir> "<question>" [--max-turns N]');
  const maxTurns = rest.includes("--max-turns") ? Number(rest[rest.indexOf("--max-turns") + 1]) : 40;
  mkdirSync(outDir, { recursive: true });
  const db = serviceClient();
  const live = liveAdapters({ outDir, log: line => process.stdout.write(`    ${line}\n`) });
  const started = new Date().toISOString();
  const result = await investigate({
    question, maxTurns, create: claudeMessages(),
    adapters: { ...live, wellIndex: county => countyWellAssociations(db, county) },
    onEvent: line => process.stdout.write(`${line}\n`),
  });
  writeFileSync(path.join(outDir, "ledger.json"), JSON.stringify({ started, finished: new Date().toISOString(), status: result.status, model: result.model, turns: result.turns, usage: result.usage, ...result.ledger.toJSON() }, null, 2));
  writeFileSync(path.join(outDir, "audit.md"), auditMarkdown(result));
  console.log(`\n${result.status} after ${result.turns} turns; ${result.ledger.evidence.size} evidence items. Audit: ${path.join(outDir, "audit.md")}`);
  if (result.ledger.finding) console.log(`\nFinding: ${result.ledger.finding.finding}`);
}

main().catch(e => { console.error(e); process.exit(1); });
