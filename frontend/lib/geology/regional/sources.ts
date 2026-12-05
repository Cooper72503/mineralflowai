/**
 * Catalog of published regional geological map layers MineralFlow can query.
 *
 * Every layer is a published contour map (structure: subsea elevation of a
 * formation top; isopach: thickness), with the publisher's own definitions,
 * dates and method text carried into every answer. Adding a basin or formation
 * means adding catalog entries and rebuilding the data files
 * (scripts/build-regional-layers.ts); the query code is basin-agnostic.
 *
 * Formation-name matching (`names`) maps what operators write on completion
 * filings to the mapped unit. `exact` names denote the mapped surface itself;
 * `interpretive` names are common usage that is usually, but not always, the
 * same surface (e.g. a filed "Wolfcamp" top in the Midland Basin is normally the
 * top of the Wolfcamp A bench). Answers and validation keep the two apart.
 */
import { normaliseFormation as canonicalFormation } from "../formations";
import { classifyBoneSpringName, type BoneSpringNameClass } from "./bone-spring-names";

export type Quantity = "top_subsea_ft" | "thickness_ft";

export interface LayerSource {
  id: string;
  basin: string;
  /** Mapped unit, as the publisher names it. */
  formation: string;
  quantity: Quantity;
  publisher: string;
  title: string;
  /** Zip as distributed and the shapefile inside it. */
  url: string; zip: string; shapefile: string; valueField: string;
  /** Publication date of the layer (metadata pubDate/CreaDate, or the file's own date). */
  publishedOn: string;
  /** "Data as of" stated by the publisher, when given. */
  dataAsOf: string | null;
  /** Publisher's definition and method, quoted from the metadata. */
  definition: string;
  method: string;
  /** Play-extent polygon for this unit, if published. */
  extent: { zip: string; shapefile: string; url: string } | null;
  names: { exact: string[]; interpretive: string[] };
}

const EIA = "U.S. Energy Information Administration";
const MAPS = "https://www.eia.gov/maps/map_data/";
const ENVERUS_STRUCTURE = "Contoured elevation maps of the top surface of a geologic formation (also called structure maps) are constructed from well-level depth measurements referenced to sea level (well observations)... Enverus DrillingInfo Inc. provides these stratigraphic picks, or formation depths, based on well log interpretation.";
const ENVERUS_ISOPACH = "The formation thickness contour maps are constructed from subsurface point thickness data from individual well observations (Enverus DrillingInfo Inc.) that include both depth to the top and the base of a formation.";
const ELEV_DEF = "Elevation contours are measured in feet (ft) and defined as true vertical depth to producing formation top and calculated by subtracting true vertical drilling depth from the elevation reference measured at the drilling site.";
const ISO_DEF = "Isopachs are thickness contours measured in feet (ft) and defined as the difference between the top of the producing formation and the next distinct formation top of a deeper formation.";

const midlandWolfcamp = (bench: "A" | "B" | "C" | "D"): LayerSource[] => {
  const zip = "Wolfcamp_Midland_Structure_Isopachs_EIA.zip";
  const extent = { zip: "Wolfcamp_Midland_Play_Boundaries_EIA.zip", shapefile: `ShalePlay_Wolfcamp${bench}_Midland_Boundary_EIA_June2020`, url: `${MAPS}Wolfcamp_Midland_Play_Boundaries_EIA.zip` };
  const names = {
    exact: [`wolfcamp ${bench}`, `wolfcamp-${bench}`, `wolfcamp (${bench})`, `wc ${bench}`, `wc-${bench}`, `wolfcamp ${bench} shale`, `wolfcamp ${bench} bench`],
    interpretive: bench === "A" ? ["wolfcamp"] : bench === "D" ? ["cline", "cline shale"] : [],
  };
  return [
    { id: `eia-midland-wolfcamp-${bench.toLowerCase()}-structure-2020`, basin: "Midland Basin", formation: `Wolfcamp ${bench}`, quantity: "top_subsea_ft", publisher: EIA,
      title: `Wolfcamp ${bench} Formation (Midland Basin) Elevation`, url: `${MAPS}${zip}`, zip, shapefile: `ShalePlay_Midland_Wolfcamp_${bench}_Elevation_EIA_202004`, valueField: "ElevTop_ft",
      publishedOn: "2020-04-20", dataAsOf: "2020-04", definition: ELEV_DEF, method: ENVERUS_STRUCTURE, extent, names },
    { id: `eia-midland-wolfcamp-${bench.toLowerCase()}-isopach-2020`, basin: "Midland Basin", formation: `Wolfcamp ${bench}`, quantity: "thickness_ft", publisher: EIA,
      title: `Wolfcamp ${bench} Formation (Midland Basin) Isopach`, url: `${MAPS}${zip}`, zip, shapefile: `ShalePlay_Midland_Wolfcamp_${bench}_Isopach_EIA_202004`, valueField: "Thick_ft",
      publishedOn: "2020-04-20", dataAsOf: "2020-04", definition: ISO_DEF, method: ENVERUS_ISOPACH, extent, names },
  ];
};

const spraberry = (part: "Upper" | "Middle" | "Lower"): LayerSource[] => {
  const cfg = {
    Upper: { zip: "Spraberry_Upperplay_boundaries_structure_isopachs.zip", s: "SpraberryUpper_Structure", sf: "Sprabery_U", t: "SpraberryUpper_Thickness", tf: "Thick_ft", ext: { zip: "Spraberry_Upperplay_boundaries_structure_isopachs.zip", shapefile: "Spraberry_Upper_Play_Extent" }, pub: "2021-12-13" },
    Middle: { zip: "SpraberryMIddleplay_boundaries_structure_isopachs.zip", s: "SpraberryMiddle_Structure", sf: "Elevation", t: "SpraberryMiddle_Thickness", tf: "Thickness", ext: { zip: "SpraberryMIddleplay_boundaries_structure_isopachs.zip", shapefile: "Spraberry_Middle_Play_Extent" }, pub: "2021-12-13" },
    Lower: { zip: "Spraberry_Lower_formation_structure_isopachs_Midland_EIA.zip", s: "Spraberry_Lower_Elevation_Elevation_Feb_2021", sf: "ElevTop_ft", t: "Spraberry_Lower_Isopach_EIA_Feb_2021", tf: "Thick_ft", ext: { zip: "Spraberry_Lower_Play_boundaries_Midland_EIA.zip", shapefile: "Spraberry_Lower_Play_Extent_EIA_Feb_2021" }, pub: "2021-03-05" },
  }[part];
  const p = part.toLowerCase();
  const names = { exact: [`${p} spraberry`, `spraberry ${p}`, `spraberry (${p})`, `${p} spraberry shale`, `${p} spraberry sand`, `${p} spraberry sd`, `${p} spbry`, `spraberry-${p}`],
    interpretive: part === "Upper" ? ["spraberry", "spraberry trend"] : [] };
  const extent = { ...cfg.ext, url: `${MAPS}${cfg.ext.zip}` };
  return [
    { id: `eia-midland-spraberry-${p}-structure`, basin: "Midland Basin", formation: `Spraberry ${part}`, quantity: "top_subsea_ft", publisher: EIA,
      title: `Spraberry ${part} structure (Midland Basin)`, url: `${MAPS}${cfg.zip}`, zip: cfg.zip, shapefile: cfg.s, valueField: cfg.sf,
      publishedOn: cfg.pub, dataAsOf: null, definition: "Structure contours: elevation of the formation top relative to sea level, in feet (the layer carries no separate definition; EIA's companion Wolfcamp layers define elevation as the drill-site elevation reference minus true vertical depth).", method: "EIA structure map of the Spraberry " + part + " (Midland Basin); the distributed layer carries no method statement.", extent, names },
    { id: `eia-midland-spraberry-${p}-isopach`, basin: "Midland Basin", formation: `Spraberry ${part}`, quantity: "thickness_ft", publisher: EIA,
      title: `Spraberry ${part} thickness (Midland Basin)`, url: `${MAPS}${cfg.zip}`, zip: cfg.zip, shapefile: cfg.t, valueField: cfg.tf,
      publishedOn: cfg.pub, dataAsOf: null, definition: "Thickness contours of the unit, in feet.", method: "EIA isopach of the Spraberry " + part + " (Midland Basin); the distributed layer carries no method statement.", extent, names },
  ];
};

const delaware = (): LayerSource[] => {
  const ext = { zip: "Wolfcamp_Delaware_Play_Boundary.zip", shapefile: "ShalePlay_Wolfcamp_Boundary_EIA_201809", url: `${MAPS}Wolfcamp_Delaware_Play_Boundary.zip` };
  const wc = (b: "A" | "B", stamp: string, pub: string): LayerSource[] => {
    const zip = `Wolfcamp_${b}_Delaware_Structure_Isopachs.zip`;
    const names = { exact: [`wolfcamp ${b.toLowerCase()}`, `wolfcamp-${b.toLowerCase()}`, `wc ${b.toLowerCase()}`], interpretive: b === "A" ? ["wolfcamp"] : [] };
    return [
      { id: `eia-delaware-wolfcamp-${b.toLowerCase()}-structure`, basin: "Delaware Basin", formation: `Wolfcamp ${b}`, quantity: "top_subsea_ft", publisher: EIA, title: `Wolfcamp ${b} (Delaware Basin) Elevation`,
        url: `${MAPS}${zip}`, zip, shapefile: `ShalePlay_Wolfcamp_${b}_Elevation_EIA_${stamp}`, valueField: "ElevTop_ft", publishedOn: pub, dataAsOf: null, definition: ELEV_DEF, method: ENVERUS_STRUCTURE, extent: ext, names },
      { id: `eia-delaware-wolfcamp-${b.toLowerCase()}-isopach`, basin: "Delaware Basin", formation: `Wolfcamp ${b}`, quantity: "thickness_ft", publisher: EIA, title: `Wolfcamp ${b} (Delaware Basin) Isopach`,
        url: `${MAPS}${zip}`, zip, shapefile: `ShalePlay_Wolfcamp_${b}_Isopach_EIA_${stamp}`, valueField: "Thick_ft", publishedOn: pub, dataAsOf: null, definition: ISO_DEF, method: ENVERUS_ISOPACH, extent: ext, names },
    ];
  };
  const bsZip = "BoneSping_Formations_Elevation_Isopach_EIA.zip";
  // The name lists below are the registered 2 December lists (they still hold sand-named tops). At match time the
  // member rule (MEMBER_RULES, below) decides first: only a carbonate-named top is exact for these three cycles.
  const bs = (unit: string, file: string, exact: string[]): LayerSource[] => [
    { id: `eia-delaware-${file.toLowerCase()}-structure`, basin: "Delaware Basin", formation: unit, quantity: "top_subsea_ft", publisher: EIA, title: `${unit} (Delaware Basin) Elevation`,
      url: `${MAPS}${bsZip}`, zip: bsZip, shapefile: `ShalePlay_${file}_Elevation_EIA_Mar2019`, valueField: "ElevTop_ft", publishedOn: "2019-03-25", dataAsOf: null, definition: ELEV_DEF, method: ENVERUS_STRUCTURE, extent: null, names: { exact, interpretive: [] } },
    { id: `eia-delaware-${file.toLowerCase()}-isopach`, basin: "Delaware Basin", formation: unit, quantity: "thickness_ft", publisher: EIA, title: `${unit} (Delaware Basin) Isopach`,
      url: `${MAPS}${bsZip}`, zip: bsZip, shapefile: `ShalePlay_${file}_Isopach_EIA_Mar2019`, valueField: "Thick_ft", publishedOn: "2019-03-25", dataAsOf: null, definition: ISO_DEF, method: ENVERUS_ISOPACH, extent: null, names: { exact, interpretive: [] } },
  ];
  const dmgZip = "Delaware_Formation_Elevation_Isopach_EIA.zip";
  return [
    ...wc("A", "201809", "2018-09-04"), ...wc("B", "201811", "2018-11-29"),
    ...bs("Avalon (Bone Spring)", "BoneSpring_Avalon", ["avalon", "avalon shale", "upper avalon", "bone spring avalon"]),
    ...bs("First Bone Spring", "FirstBoneSpring", ["1st bone spring", "first bone spring", "1st bone spring sand", "1st bs sand", "first bone spring sand"]),
    ...bs("Second Bone Spring", "SecondBoneSpring", ["2nd bone spring", "second bone spring", "2nd bone spring sand", "2nd bs sand", "second bone spring sand"]),
    ...bs("Third Bone Spring", "ThirdBoneSpring", ["3rd bone spring", "third bone spring", "3rd bone spring sand", "3rd bs sand", "third bone spring sand"]),
    { id: "eia-delaware-delaware-mountain-group-structure", basin: "Delaware Basin", formation: "Delaware (Delaware Mountain Group)", quantity: "top_subsea_ft", publisher: EIA, title: "Delaware formation Elevation",
      url: `${MAPS}${dmgZip}`, zip: dmgZip, shapefile: "Formation_Delaware_Elevation_EIA_201910", valueField: "ElevTop_ft", publishedOn: "2019-10-29", dataAsOf: "2019-10", definition: ELEV_DEF, method: ENVERUS_STRUCTURE, extent: null,
      names: { exact: ["delaware", "delaware mountain group", "delaware sand", "bell canyon"], interpretive: [] } },
    { id: "eia-delaware-delaware-mountain-group-isopach", basin: "Delaware Basin", formation: "Delaware (Delaware Mountain Group)", quantity: "thickness_ft", publisher: EIA, title: "Delaware formation Isopach",
      url: `${MAPS}${dmgZip}`, zip: dmgZip, shapefile: "Formation_Delaware_Isopach_EIA_201910", valueField: "Thick_ft", publishedOn: "2019-10-29", dataAsOf: "2019-10", definition: ISO_DEF, method: ENVERUS_ISOPACH, extent: null,
      names: { exact: ["delaware", "delaware mountain group", "delaware sand", "bell canyon"], interpretive: [] } },
  ];
};

/** Permian-wide Wolfcamp top (2017): covers the Delaware, Central Basin Platform, Midland Basin and shelves. */
const permianWolfcamp: LayerSource[] = [
  { id: "eia-permian-wolfcamp-structure-2017", basin: "Permian Basin (all sub-basins)", formation: "Wolfcamp (top of formation)", quantity: "top_subsea_ft", publisher: EIA, title: "Wolfcamp Formation Elevation",
    url: `${MAPS}Wolfcamp_Elevation_Isopachs.zip`, zip: "Wolfcamp_Elevation_Isopachs.zip", shapefile: "Wolfcamp_Formation_Elevation_201712", valueField: "ZLEVEL", publishedOn: "2017-12-19", dataAsOf: "2017-12",
    definition: "Elevation of the top of the Wolfcamp formation in feet (metadata: \"represents the elevation of the top of the Wolfcamp formation in feet\").", method: "EIA based on DrillingInfo Inc. Created December 2017. The control wells' picks are published with the map (Wells_WolfCamp_with_StratigraphicPicks_201712).", extent: null,
    names: { exact: ["wolfcamp", "wolfcamp formation", "top wolfcamp", "wolfcamp top"], interpretive: [] } },
  { id: "eia-permian-wolfcamp-isopach-2017", basin: "Permian Basin (all sub-basins)", formation: "Wolfcamp (top of formation)", quantity: "thickness_ft", publisher: EIA, title: "Wolfcamp Formation Isopach, 400-Foot Interval",
    url: `${MAPS}Wolfcamp_Elevation_Isopachs.zip`, zip: "Wolfcamp_Elevation_Isopachs.zip", shapefile: "Wolfcamp_Isopach_400FootInterval_201712", valueField: "ZLEVEL", publishedOn: "2017-12-19", dataAsOf: "2017-12",
    definition: "Isopachs of the Wolfcamp formation in 400-foot intervals.", method: "EIA based on DrillingInfo Inc. Created December 2017.", extent: null,
    names: { exact: ["wolfcamp", "wolfcamp formation"], interpretive: [] } },
];

export const LAYER_SOURCES: LayerSource[] = [
  ...midlandWolfcamp("A"), ...midlandWolfcamp("B"), ...midlandWolfcamp("C"), ...midlandWolfcamp("D"),
  ...spraberry("Upper"), ...spraberry("Middle"), ...spraberry("Lower"),
  ...delaware(), ...permianWolfcamp,
];

/** Framework layers: basin outlines, sub-basins, faults. */
export const FRAMEWORK_SOURCES = {
  zip: "PermianBasin_Boundary_Structural_Tectonic.zip", url: `${MAPS}PermianBasin_Boundary_Structural_Tectonic.zip`, publishedOn: "2017-12-19", publisher: EIA,
  subBasins: "Permian_SubBasins_201712", extent: "PermianBasin_Extent_201712", faults: "Faults_Permian_201712",
  controlWells: "Wells_WolfCamp_with_StratigraphicPicks_201712",
  note: "Source: EIA based on DrillingInfo Inc., Bureau of Economic Geology, and U.S. Geological Survey. Created December 2017.",
};

/** Normalised formation name for matching filed names to catalog names. */
export const normaliseFormation = (s: string) => s.toLowerCase().replace(/[._,]/g, " ").replace(/\bfm\b|\bformation\b/g, "").replace(/\s+/g, " ").trim();

/**
 * Layers whose mapped top is one member of a depositional cycle. EIA's First, Second and Third Bone Spring surfaces
 * agree with the tops operators file as the cycle's carbonate (lime) member (median map − filed +36, −13, +67 ft);
 * tops filed as the cycle's sand lie 387–647 ft deeper; tops filed under the bare cycle name agree with the carbonate
 * in Loving County and lie between the two, or near the sand, elsewhere. EIA's report places "the sandstone members in
 * the base of each interval". So only a carbonate-named top is the mapped surface ("exact"); a top that names the
 * cycle's sand, shale, an unqualified or qualified cycle name, or several members is "interpretive", and the
 * reading's measured error (measured-error.ts) gives the bias of its class. The published surface is never adjusted.
 */
export interface MemberRule { cycle: 1 | 2 | 3; mapped: "carbonate"; basis: string }
const BONE_SPRING_BASIS = "docs/validation/bone-spring-discrepancy-results-2026-12-03.md (median map − filed by class of filed name, set \"all\", interpolated). The carbonate-top reading is confirmed by the registered definition test for the Third Bone Spring only; for the First and Second it rests on the carbonate class's agreement with the map";
const MEMBER_RULES: Record<string, MemberRule> = {
  "Delaware Basin|First Bone Spring": { cycle: 1, mapped: "carbonate", basis: `Carbonate-named tops +36 ft (n 72), sand-named +573 ft (n 672), unqualified +545 ft (n 1,484): ${BONE_SPRING_BASIS}` },
  "Delaware Basin|Second Bone Spring": { cycle: 2, mapped: "carbonate", basis: `Carbonate-named tops −13 ft (n 137), sand-named +387 ft (n 737), unqualified +167 ft (n 2,666): ${BONE_SPRING_BASIS}` },
  "Delaware Basin|Third Bone Spring": { cycle: 3, mapped: "carbonate", basis: `Carbonate-named tops +67 ft (n 252), sand-named +647 ft (n 729), unqualified +449 ft (n 3,098): ${BONE_SPRING_BASIS}` },
};
type LayerRef = { names: { exact: string[]; interpretive: string[] }; basin?: string; formation?: string };
export const memberRuleOf = (f: { basin?: string; formation?: string }): MemberRule | null => (f.basin && f.formation ? MEMBER_RULES[`${f.basin}|${f.formation}`] ?? null : null);

export interface FiledMember { cycle: 1 | 2 | 3; filedNameClass: BoneSpringNameClass; mapped: boolean; rule: MemberRule }
/** For a layer whose mapped top is one member of a cycle: which member a filed top of that cycle names, and whether it is the mapped one. */
export function filedMember(name: string, f: { basin?: string; formation?: string }): FiledMember | null {
  const rule = memberRuleOf(f);
  if (!rule) return null;
  const k = classifyBoneSpringName(name);
  if (k.cycle !== rule.cycle || !k.cls || k.base) return null;
  return { cycle: k.cycle, filedNameClass: k.cls, mapped: k.cls === rule.mapped, rule };
}

/**
 * The catalog formation a filed name denotes, if any: exact (the mapped surface) or interpretive (common usage, or
 * another member of the mapped cycle). `ignoreMember` reproduces the name rule of the registered 1–3 December
 * validation runs, before the member rule above existed.
 */
export function matchFiledName(name: string, f: LayerRef, opts: { ignoreMember?: boolean } = {}): "exact" | "interpretive" | null {
  if (!opts.ignoreMember) { const m = filedMember(name, f); if (m) return m.mapped ? "exact" : "interpretive"; }
  // Operators append remarks to names on the W-2 ("WOLFCAMP - HIGH PRESSURE, H2S"); match on the name itself.
  const n = normaliseFormation(name.replace(/\s+-\s+.*$/, "").replace(/,.*$/, "")).replace(/^top (of )?/, "");
  if (f.names.exact.some(x => normaliseFormation(x) === n)) return "exact";
  if (f.names.interpretive.some(x => normaliseFormation(x) === n)) return "interpretive";
  // Otherwise through the canonical dictionary (aliases, abbreviations, misspellings: "WFMP A", "1ST BONE SPRING SANDSTONE").
  const c = canonicalFormation(name);
  if (!c.canonical || c.boundary === "base") return null;
  const canon = (xs: string[]) => new Set(xs.map(x => canonicalFormation(x)).filter(x => x.canonical && x.match !== "interpretive").map(x => x.canonical));
  if (canon(f.names.exact).has(c.canonical)) return c.match === "interpretive" ? "interpretive" : "exact";
  if (canon(f.names.interpretive).has(c.canonical)) return "interpretive";
  return null;
}
