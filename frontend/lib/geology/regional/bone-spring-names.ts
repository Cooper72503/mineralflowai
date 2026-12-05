/**
 * Which member of a Bone Spring cycle a filed name names: the name classes of the registered Bone Spring
 * investigation (docs/validation/bone-spring-discrepancy-protocol-2026-12-03.md, "Name classes"). The code is the
 * classifier that produced the measured bias by class (moved unchanged from scripts/investigate-bone-spring.ts), so
 * a filed name is classed here exactly as it was when the bias was measured.
 */
export type BoneSpringNameClass = "sand" | "carbonate" | "shale" | "mixed" | "unqualified" | "other";
export interface BoneSpringName { cycle: 1 | 2 | 3 | null; cls: BoneSpringNameClass | null; base: boolean; avalonBase: boolean; why?: string }

const OTHER_UNITS = /\b(WOLFCAMP|DEAN|AVALON|CHERRY|BRUSHY|MORROW|PHANTOM)\b/;
const ORD: Record<number, Set<string>> = { 1: new Set(["1ST", "FIRST", "FRIST", "1"]), 2: new Set(["2ND", "SECOND", "SECONG", "2"]), 3: new Set(["3RD", "THIRD", "3"]) };
const SAND = new Set(["SAND", "SANDSTONE", "SD", "SS", "SN", "SNDST"]), CARB = new Set(["CARB", "CARBONATE", "LIME", "LIMESTONE", "LM", "LS", "DOLO", "DOLOMITE"]), SHALE = new Set(["SHALE", "SH"]);
const QUAL = new Set(["UPPER", "LOWER", "MIDDLE", "MID"]);

export function classifyBoneSpringName(raw: string): BoneSpringName {
  let n = raw.toUpperCase().replace(/[_\-/(),."']/g, " ").replace(/\s+/g, " ").trim();
  const avalonBase = /\bAVALON\b/.test(n) && /\b(BASE|LOWER|LWR)\b/.test(n);
  const sandCode = /\bBS[123]S\b/.test(n);
  n = n.replace(/\b([123])(BONE)\b/g, "$1 $2").replace(/\b(BSPG|BS)([123])(S?)\b/g, "$1 $2 $3").replace(/\b3 RD\b/g, "3RD").replace(/\s+/g, " ").trim();
  const t = n.split(" ");
  const base = t.some(x => x === "BASE" || x === "BASAL");
  if (!t.some(x => x === "BONE" || x === "BSPG" || x === "BS")) return { cycle: null, cls: null, base, avalonBase, why: "not Bone Spring" };
  if (OTHER_UNITS.test(n)) return { cycle: null, cls: null, base, avalonBase, why: "names another unit" };
  const cycles = ([1, 2, 3] as const).filter(k => t.some(x => ORD[k].has(x)));
  if (cycles.length !== 1) return { cycle: null, cls: null, base, avalonBase, why: cycles.length ? "several cycles" : "no cycle" };
  const lith = new Set<string>();
  for (const x of t) { if (SAND.has(x) || (sandCode && x === "S")) lith.add("sand"); if (CARB.has(x)) lith.add("carbonate"); if (SHALE.has(x)) lith.add("shale"); }
  const qualified = t.some(x => QUAL.has(x) || (/^[A-D]$/.test(x)));
  const cls: BoneSpringNameClass = lith.size > 1 ? "mixed" : lith.size === 1 ? ([...lith][0] as BoneSpringNameClass) : qualified ? "other" : "unqualified";
  return { cycle: cycles[0], cls, base, avalonBase };
}
