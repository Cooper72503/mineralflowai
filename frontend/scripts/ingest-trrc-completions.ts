/**
 * Turn TRRC's bulk daily completion files into one NDJSON file of completion
 * records with formation tops.
 *
 *   npx tsx scripts/ingest-trrc-completions.ts <dir-of-daily-zips> <out.ndjson.gz>
 *
 * Each line is one packet (W-2 or G-1, approved or submitted) with its API,
 * dates, wellbore profile, filed elevation and datum, MD/TVD, and every
 * formation row (name, TVD, MD, encountered, remark, isolated), plus the daily
 * zip it came from and that zip's SHA-256.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { readDailyZip } from "../lib/geology/discovery/trrc-bulk-completions";

const [dir, out] = process.argv.slice(2);
if (!dir || !out) { console.error("usage: ingest-trrc-completions.ts <dir> <out.ndjson.gz>"); process.exit(1); }

(async () => {
  const zips = readdirSync(dir).filter(f => /^\d{2}-\d{2}-\d{4}\.zip$/.test(f)).sort((a, b) => a.slice(6, 10).localeCompare(b.slice(6, 10)) || a.localeCompare(b));
  const lines: string[] = [];
  let packets = 0, withTops = 0, problems = 0;
  const unreadable: string[] = [];
  for (const [k, z] of zips.entries()) {
    const p = path.join(dir, z);
    const sha = createHash("sha256").update(readFileSync(p)).digest("hex");
    const r = await readDailyZip(p);
    unreadable.push(...r.unreadable.map(u => `${z}: ${u}`));
    for (const c of r.completions) {
      packets++;
      if (c.problems.length) problems++;
      if (!c.formations.length) continue;
      withTops++;
      lines.push(JSON.stringify({ ...c, source: { file: z, sha256: sha } }));
    }
    if ((k + 1) % 200 === 0) console.log(`${k + 1}/${zips.length} days, ${packets} packets, ${withTops} with tops`);
  }
  writeFileSync(out, gzipSync(Buffer.from(lines.join("\n"))));
  writeFileSync(out.replace(/\.ndjson\.gz$/, ".summary.json"), JSON.stringify({ days: zips.length, first: zips[0], last: zips.at(-1), packets, withTops, packetsWithProblems: problems, unreadable }, null, 1));
  console.log(`wrote ${out}: ${withTops} packets with tops of ${packets} (${problems} with a located-field problem; ${unreadable.length} unreadable entries)`);
})();
