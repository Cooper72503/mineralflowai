/**
 * One table row per benchmark run, from the files scripts/discovery-bench.ts and /usr/bin/time -l wrote:
 * <dir>/<label>.report.json and <dir>/<label>.time. Wall and CPU from /usr/bin/time (whole process, startup included),
 * phases and peaks from the report.
 *   npx tsx scripts/perf/summarise.ts <dir> <label> [<label> …]
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const [dir, ...labels] = process.argv.slice(2);
const rows: string[] = ["| run | candidates / subjects | wall s | CPU s (user+sys) | stage 0 wall s | stage 1 wall s | peak RSS MB | peak heap MB | GC ms | store file reads | max event-loop block ms |", "|---|---|---|---|---|---|---|---|---|---|---|"];
for (const l of labels) {
  const r = JSON.parse(readFileSync(path.join(dir, `${l}.report.json`), "utf8"));
  const tf = path.join(dir, `${l}.time`);
  const t = existsSync(tf) ? readFileSync(tf, "utf8") : "";
  const m = t.match(/([\d.]+) real\s+([\d.]+) user\s+([\d.]+) sys/);
  const rss = t.match(/(\d+)\s+maximum resident set size/);
  const p = r.phases;
  const f = (v: number | undefined, d = 1) => (v === undefined || v === null ? "–" : (Math.round(v * 10 ** d) / 10 ** d).toLocaleString("en-US"));
  rows.push(`| ${l} | ${r.result.stage0Candidates} / ${r.result.subjects ?? "–"} | ${m ? f(+m[1]) : f(p.total.wallMs / 1000)} | ${m ? f(+m[2] + +m[3]) : f((p.total.cpuUserMs + p.total.cpuSystemMs) / 1000)} | ${f(p.stage0.wallMs / 1000)} | ${f(p.stage1.wallMs / 1000)} | ${rss ? f(+rss[1] / 2 ** 20, 0) : f(r.memory.peakRssMB, 0)} | ${f(r.memory.peakHeapUsedMB, 0)} | ${f(p.total.gc.ms, 0)} | ${p.total.storeReads.reads} | ${f(r.memory.eventLoop?.maxBlockedMs, 0)} |`);
}
console.log(rows.join("\n"));
