/**
 * localSurface's search for the least-median plane skips triples that cannot beat the best so far (performance,
 * 2026-12-03). This checks it against the search it replaced, which sorted every triple's squared residuals, on
 * random and degenerate neighbourhoods: the fits must be identical, bit for bit.
 */
import { describe, expect, it } from "vitest";
import { localSurface, type Neighbour } from "../surface";
import { referenceLocalSurface as reference } from "./surface-reference";

let seed = 11;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
/** A neighbourhood: a tilted plane with noise, mispicks, wells on one line, twins at one spot, rounded depths. */
function neighbourhood(i: number): Neighbour[] {
  const n = 1 + (i % 16), kind = i % 7;
  const a = -6000 + rand() * 4000, b = (rand() - 0.5) * 80, c = (rand() - 0.5) * 80;
  const ns: Neighbour[] = [];
  for (let k = 0; k < n; k++) {
    let dx = (rand() - 0.5) * 6, dy = (rand() - 0.5) * 6;
    if (kind === 1) dy = 0.5 * dx;                                   // collinear
    if (kind === 2 && k % 3 === 0 && k) { dx = ns[k - 1].dx; dy = ns[k - 1].dy; } // twins
    let z = a + b * dx + c * dy + (rand() - 0.5) * (kind === 3 ? 400 : 30);
    if (kind === 4 && rand() < 0.3) z += (rand() - 0.5) * 3000;          // mispicks
    if (kind === 5) z = Math.round(z / 10) * 10;                          // rounded tops: ties in residuals
    if (kind === 6) z = a;                                                // flat: every residual zero
    ns.push({ c: { api10: `42329${String(90000 + k)}`, lat: 32 + dy / 69, lng: -102 + dx / 58.6, z, datum: "measured" as never, county: "329" }, d: Math.hypot(dx, dy), dx, dy });
  }
  return ns.sort((x, y) => x.d - y.d);
}

describe("localSurface (least-median search with early exit)", () => {
  it("gives exactly the fits of the full search on random and degenerate neighbourhoods", () => {
    let robust = 0;
    for (let i = 0; i < 6000; i++) {
      const ns = neighbourhood(i);
      const want = reference(ns), got = localSurface(ns);
      expect(got, `case ${i}`).toEqual(want);
      if (want && Object.is(want.subseaFt, got!.subseaFt) === false) throw Error(`case ${i}: subsea differs in sign of zero or NaN`);
      if (got?.method === "robust_plane") robust++;
    }
    expect(robust).toBeGreaterThan(2000);
  });
});
