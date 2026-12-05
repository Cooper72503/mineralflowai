/**
 * localSurface speed on full 16-well neighbourhoods (a tilted plane with noise and 20% mispicks), against the
 * full-sort search it replaced (lib/intelligence/formation/__tests__/surface-reference.ts). µs per fit.
 *   npx tsx scripts/perf/local-surface-speed.ts
 */
import { localSurface, type Neighbour } from "../../lib/intelligence/formation/surface";
import { referenceLocalSurface } from "../../lib/intelligence/formation/__tests__/surface-reference";
let seed = 5;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const sets: Neighbour[][] = [];
for (let i = 0; i < 5000; i++) {
  const a = -6000 + rand() * 4000, b = (rand() - 0.5) * 80, c = (rand() - 0.5) * 80, ns: Neighbour[] = [];
  for (let k = 0; k < 16; k++) { const dx = (rand() - 0.5) * 6, dy = (rand() - 0.5) * 6; ns.push({ c: { api10: String(4232900000 + k), lat: 0, lng: 0, z: a + b * dx + c * dy + (rand() - 0.5) * 30 + (rand() < 0.2 ? (rand() - 0.5) * 3000 : 0), datum: "measured" as never, county: "329" }, d: Math.hypot(dx, dy), dx, dy }); }
  sets.push(ns.sort((x, y) => x.d - y.d));
}
const run = (f: (ns: Neighbour[]) => unknown, label: string) => {
  for (let r = 0; r < 2; r++) { const t = performance.now(); for (const s of sets) f(s); if (r) console.log(label, ((performance.now() - t) * 1000 / sets.length).toFixed(1), "µs per fit"); }
};
run(referenceLocalSurface, "before (full sort of every triple)");
run(localSurface, "after (early exit)");
