/**
 * Core availability and core analyses from public lists whose terms permit use, and the register of the
 * datasets that were examined, integrated or not, with their terms (docs: the WS-G report of 2–3 December 2026).
 *
 * Core existence is "measured" evidence that rock from an interval exists in a repository. It is not a rock
 * property. Core analyses are measured rock properties of the sampled well only. Elsewhere they are offset
 * analogs at most.
 */
import coreIndex from "./data/cores-usgs-crc-texas.json";
import farnsworth from "./data/core-analyses-farnsworth.json";
import type { Provenance } from "../contracts";

export interface CoreDataset {
  id: string;
  title: string;
  publisher: string;
  url: string;
  /** Terms as stated by the publisher, or why they are unclear. */
  terms: string;
  integrated: boolean;
  /** For an integrated dataset: what is held, when retrieved, and the SHA-256 of the file as retrieved. */
  holding?: { retrieved: string; sha256: string; content: string };
  /** For one not integrated: why not, and what would change that. */
  reason?: string;
}

export const CORE_DATASETS: CoreDataset[] = [
  {
    id: "usgs-crc-texas-cores", title: "USGS Core Research Center Well Catalog — cores from Texas wells (CSV export of the catalog's Texas core search)",
    publisher: "U.S. Geological Survey, National Geological and Geophysical Data Preservation Program, Core Research Center (Lakewood, Colorado)", url: "https://my.usgs.gov/crcwc/",
    terms: "USGS-produced data are in the U.S. public domain and may be used without permission; USGS asks to be acknowledged as the source (USGS copyright FAQ).",
    integrated: true, holding: { retrieved: "2026-12-03", sha256: "e70843a738224ab8b5ee365b890569e77298d9c65c02d5ff23acd21b66fce6a8", content: "56 core intervals from Texas wells: library number, API (19), county, formation as catalogued, age, depth interval, core type, photo/thin-section/analysis flags. Well names and operators are not stored." },
  },
  {
    id: "netl-edx-farnsworth-legacy-core", title: "Farnsworth Unit Legacy Core Data (Morrow sandstone, Ochiltree County, Texas)",
    publisher: "NETL Energy Data eXchange (U.S. DOE); New Mexico Tech for the Southwest Regional Partnership on Carbon Sequestration (DE-FC26-05NT42591); DOI 10.18141/2528069",
    url: "https://edx.netl.doe.gov/dataset/farnsworth-unit-legacy-core-data",
    terms: "Open Data Commons Attribution License, as stated on the EDX dataset page; attribution: Farnsworth Unit Legacy Core Data, New Mexico Tech for the Southwest Regional Partnership, NETL EDX, DOI 10.18141/2528069.",
    integrated: true, holding: { retrieved: "2026-12-03", sha256: "622a1d205209c58eec0e5862ff5a665e8004d55d83754efbe1fbe0aa5e6a4e60", content: "197 core-plug measurements (depth, horizontal and vertical permeability, porosity) from 9 wells. 919 rows are left out because their columns are ambiguous (porosity-range values under the vertical-permeability heading, no porosity column). The publisher notes that measurement dates are unknown." },
  },
  {
    id: "beg-continuum", title: "BEG Integrated Core and Log Database (CONTINUUM)", publisher: "Bureau of Economic Geology, The University of Texas at Austin",
    url: "https://coastal.beg.utexas.edu/arcgis/rest/services/continuum/continuumsearch/MapServer/1",
    terms: "Public search; no statement permitting bulk retention or reuse found.",
    integrated: false, reason: "Bulk indexing would retain BEG's catalogue. MINERAL_FINDER_BEG_METADATA_ACCESS stays unset until Cooper confirms permission with BEG; per-well lookups remain the Mineral Finder connector's job under that flag.",
  },
  {
    id: "beg-core-inventories", title: "BEG Austin and Midland core repository inventories (Excel)", publisher: "Bureau of Economic Geology",
    url: "https://www.beg.utexas.edu/node/1969", terms: "Offered free on request from BEG staff; no public download.",
    integrated: false, reason: "No public list to read; requesting it means contacting BEG, which this work does not do.",
  },
  {
    id: "beg-ri271-permian-play-portfolio", title: "Play Analysis and Digital Portfolio of Major Oil Reservoirs in the Permian Basin (RI 271): reservoir database, GIS project, play maps",
    publisher: "Bureau of Economic Geology (DOE cooperative agreement DE-FC26-02NT15131)", url: "https://www.beg.utexas.edu/resprog/permianbasin/playanalysis.htm",
    terms: "The download page states no terms. BEG states that its publications are copyrighted and that electronic or digital reproduction needs written permission (store.beg.utexas.edu/about; requests to pubsales@beg.utexas.edu). The EDX catalogue record labelled \"Other (Open)\" links only the OSTI report, not the data files.",
    integrated: false, reason: "No permission to reproduce the reservoir database. Facts from it (e.g. 1,339 reservoirs over 1 MMbbl in 32 plays through 2000) may be cited with the source; the tables are not copied.",
  },
  {
    id: "beg-atlas-major-texas-oil-reservoirs", title: "Atlas of Major Texas Oil Reservoirs (1983) and its Database (1991)", publisher: "Bureau of Economic Geology",
    url: "https://store.beg.utexas.edu/atlases-major-oil/146-at0004.html", terms: "Sold BEG publications; copyright; digital reproduction needs written permission.",
    integrated: false, reason: "Not openly licensed.",
  },
  {
    id: "beg-gomrq", title: "Northern Gulf of Mexico Reservoir-Quality Database", publisher: "Bureau of Economic Geology", url: "https://www.beg.utexas.edu/node/6395",
    terms: "Licensed from BEG for a fee.", integrated: false, reason: "Not openly licensed.",
  },
  {
    id: "texas-data-repository-beg", title: "BEG collection on the Texas Data Repository (Dataverse)", publisher: "Bureau of Economic Geology / Texas Digital Library",
    url: "https://dataverse.tdl.org/dataverse/BEG", terms: "Unknown: not read.",
    integrated: false, reason: "The site refused automated requests (HTTP 403 from its content-delivery network). Not bypassed; a person can review it in a browser.",
  },
  {
    id: "usgs-crc-sciencebase", title: "USGS CRC Collection of Core (ScienceBase CSV)", publisher: "U.S. Geological Survey", url: "https://www.sciencebase.gov/catalog/item/4f4e49dae4b07f02db5e0486",
    terms: "U.S. public domain.", integrated: false, reason: "ScienceBase is not automated (bot protection). The CRC Well Catalog export above covers the Texas cores.",
  },
];

export interface CoreInterval { library: string; api10: string | null; county: string | null; formationFiled: string | null; canonical: string | null; canonicalMatch: string | null; age: string | null; topFt: number | null; baseFt: number | null; type: string | null; photos: boolean; thinSections: boolean; analysis: boolean; restriction: string | null }
export interface CoreSample { well: string; depthFt: number; horizontalPermMd: number | null; verticalPermMd: number | null; porosityPct: number }

const CRC = (coreIndex as { rows: CoreInterval[] }).rows;
const FW = farnsworth as { formation: string; wells: { well: string; api10: string | null }[]; samples: CoreSample[] };
const dataset = (id: string) => CORE_DATASETS.find(d => d.id === id)!;
const source = (id: string) => ({ dataset: dataset(id).title, ref: dataset(id).url, asOf: dataset(id).holding?.retrieved ?? null });

/** Core intervals held in a public repository for a well (USGS CRC; the BEG catalogue is not indexed, see CORE_DATASETS). */
export function coresOf(api10: string): (CoreInterval & { repository: string; provenance: Provenance })[] {
  return CRC.filter(c => c.api10 === api10).map(c => ({ ...c, repository: `USGS Core Research Center, library ${c.library}`, provenance: { class: "measured", sources: [source("usgs-crc-texas-cores")], note: "Core exists in the repository for this interval (catalogue record); not a rock property." } }));
}

/** Published core-plug analyses of a well, with summary statistics, or null when the well has none. */
export function coreAnalysesOf(api10: string): { formation: string; samples: CoreSample[]; porosityMeanPct: number; horizontalPermMedianMd: number | null; topFt: number; baseFt: number; provenance: Provenance } | null {
  const w = FW.wells.find(x => x.api10 === api10);
  if (!w) return null;
  const s = FW.samples.filter(x => x.well === w.well).sort((a, b) => a.depthFt - b.depthFt);
  if (!s.length) return null;
  const k = s.map(x => x.horizontalPermMd).filter((v): v is number => v !== null).sort((a, b) => a - b);
  return {
    formation: FW.formation, samples: s, porosityMeanPct: Math.round((s.reduce((a, b) => a + b.porosityPct, 0) / s.length) * 10) / 10,
    horizontalPermMedianMd: k.length ? k[Math.floor((k.length - 1) / 2)] : null, topFt: s[0].depthFt, baseFt: s[s.length - 1].depthFt,
    provenance: { class: "measured", sources: [source("netl-edx-farnsworth-legacy-core")], note: `${s.length} core-plug measurements of well ${w.well} (Farnsworth Unit numbering); depth reference and measurement dates not stated by the publisher.` },
  };
}
