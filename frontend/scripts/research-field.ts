/**
 * Independent field research run: retrieve the public evidence for one reservoir
 * and write the inventory plus every retrieved document (named by SHA-256).
 *
 *   tsx --env-file=.env.local scripts/research-field.ts <reservoirId> <outDir> [--max-wells N] [--max-scan-mb N]
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to read the
 * Mineral Finder's TRRC well index (reads only). Every other source is public.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { reservoirById } from "../lib/geology/reservoirs";
import { researchField } from "../lib/geology/discovery/research-field";
import { countyWellAssociations, liveAdapters, serviceClient } from "../lib/geology/discovery/live-adapters";

async function main() {
  const [id, outDir, ...rest] = process.argv.slice(2);
  const flag = (name: string) => rest.includes(name) ? Number(rest[rest.indexOf(name) + 1]) : undefined;
  const reservoir = id ? reservoirById(id) : null;
  if (!reservoir || !outDir) throw Error("usage: research-field.ts <reservoirId> <outDir> [--max-wells N] [--max-scan-mb N]");

  const candidates = await countyWellAssociations(serviceClient(), "GAINES");
  console.log(`TRRC well index: ${new Set(candidates.map(c => c.api10)).size} Gaines wells with locations`);
  const adapters = liveAdapters({ outDir, maxScanMb: flag("--max-scan-mb"), log: line => process.stdout.write(`${line}\n`) });
  const inventory = await researchField(reservoir, candidates, adapters, { maxWells: flag("--max-wells"), pauseMs: 250 });

  writeFileSync(path.join(outDir, "inventory.json"), JSON.stringify(inventory, null, 2));
  console.log(`\n${inventory.reservoir.name}: ${inventory.wells.length} wells`);
  for (const s of inventory.sources) console.log(`  [${s.status}] ${s.label}: ${s.detail}`);
  console.log("\nEngine inputs:");
  for (const n of inventory.needs) console.log(`  ${n.status === "supplied" ? "SUPPLIED " : "NOT FOUND"} ${n.input} — ${n.evidence}`);
}

main().catch(e => { console.error(e); process.exit(1); });
