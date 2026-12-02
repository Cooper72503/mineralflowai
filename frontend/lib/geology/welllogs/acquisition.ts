/**
 * How each well log TRRC lists can be obtained, and what MineralFlow can do with it once held.
 *
 * Established 2026-12-02 from TRRC's own pages:
 *  - The monthly Well Log Lists (rrc.texas.gov "Well Records – GIS Well Logs") are published files:
 *    MineralFlow reads them automatically (catalog.ts).
 *  - The Public GIS Viewer's Well Logs layer (gis.rrc.texas.gov …/RRC_Public_Viewer_Srvs/MapServer/8)
 *    carries only the API number of each imaged log; its "Well Logs" link opens the imaged-records
 *    portal. Automated reads give counts per well, not files.
 *  - The imaged-records portal (Neubus, rrcsearch3.neubus.com, profile 15 "Oil & Gas Well Logs")
 *    serves each TIFF or LAS file, behind a CAPTCHA. MineralFlow never automates it; a person
 *    retrieves the file and imports it.
 *  - Energy-Depot (energy-depot.us, run by Neubus) offers volume download of Well Records, Dry Hole,
 *    Well Logs and P-17 images. It requires registration (company and e-mail) and Texas Public
 *    Information Act pricing applies. An account holder must register and order.
 *  - TRRC Central Records (records@rrc.texas.gov; well logs ims@rrc.texas.gov) supplies copies on
 *    request under the Public Information Act.
 *  - Logs received before July 2004 are not imaged by TRRC; the Bureau of Economic Geology's
 *    Geophysical Log Facility holds them on paper.
 */
import type { CatalogLog, LibraryLogFile } from "../../brain/tool-kit";

export const NEUBUS_WELL_LOGS = "https://rrcsearch3.neubus.com/search-profile?profileId=15";
export const neubusWellLogUrl = (api10: string) => `${NEUBUS_WELL_LOGS}&search_fields-api_no=${api10.slice(2)}`;

export type ChannelId = "library" | "trrc_imaged_records" | "energy_depot" | "trrc_records_request" | "operator" | "beg_log_facility";
export interface Route { channel: ChannelId; automated: boolean; requires: string | null; how: string }

export const CHANNELS: Record<Exclude<ChannelId, "library">, { name: string; automated: false; requires: string; cost: string }> = {
  trrc_imaged_records: { name: "TRRC imaged records (Neubus), Oil & Gas Well Logs", automated: false, requires: "a person to pass the portal's CAPTCHA and download the file", cost: "no charge to view or download individual files" },
  energy_depot: { name: "Energy-Depot volume download (Neubus, for TRRC)", automated: false, requires: "an Energy-Depot account (company name and e-mail registration) and an order", cost: "Texas Public Information Act pricing" },
  trrc_records_request: { name: "TRRC Central Records request", automated: false, requires: "a written request to records@rrc.texas.gov (well logs: ims@rrc.texas.gov)", cost: "Texas Public Information Act charges" },
  operator: { name: "The operator of record", automated: false, requires: "the operator's agreement; often the original digital (LAS/DLIS) data and calibrations", cost: "by agreement" },
  beg_log_facility: { name: "Bureau of Economic Geology Geophysical Log Facility", automated: false, requires: "an order to the facility (logs received by TRRC before July 2004)", cost: "facility fees" },
};

export type Interpretability = "digital_curves" | "raster_requires_validated_digitizing" | "not_a_log_curve";

/** What MineralFlow can do with a log of this format and content once the file is held. */
export function interpretability(log: Pick<CatalogLog, "format" | "families">, validatedRasterFamilies: string[]): { kind: Interpretability; note: string } {
  if (log.format === "las") return { kind: "digital_curves", note: "Original digital curves: read directly by the petrophysics engine once the file is held (the curves present are known only after reading the file)." };
  const curveFamilies = log.families.filter(f => ["gamma_ray", "resistivity", "density", "neutron", "sonic", "spectral_gamma", "pe", "sp", "caliper", "mwd"].includes(f));
  if (!curveFamilies.length) return { kind: "not_a_log_curve", note: `Listed as ${log.families.join(", ") || "unspecified"}: not a porosity, saturation or shale curve.` };
  const ok = curveFamilies.filter(f => validatedRasterFamilies.includes(f));
  return { kind: "raster_requires_validated_digitizing", note: `${log.format === "pdf" ? "PDF" : "TIFF"} image of a printed log: curves must be digitized from the raster. ${ok.length
    ? `Digitized ${ok.join(", ")} curves may be used (validated); other curves stay unusable.`
    : "No curve family has yet passed validation against original digital measurements, so digitized values are recorded but not used in calculations."} TRRC's description names the log type the operator filed under; the curves actually on the image are known only once it is read.` };
}

export interface AcquisitionPlan {
  log: CatalogLog;
  held: LibraryLogFile | null;
  status: "held" | "not_held";
  routes: Route[];
  interpretation: { kind: Interpretability; note: string };
}

export function acquisitionPlan(log: CatalogLog, held: LibraryLogFile | null, validatedRasterFamilies: string[]): AcquisitionPlan {
  const interpretation = interpretability(log, validatedRasterFamilies);
  if (held) return { log, held, status: "held", routes: [{ channel: "library", automated: true, requires: null, how: `Held by MineralFlow (${held.provenance}); SHA-256 ${held.sha256}.` }], interpretation };
  const api = log.api10 ?? "";
  const routes: Route[] = [
    { channel: "trrc_imaged_records", automated: false, requires: CHANNELS.trrc_imaged_records.requires,
      how: `Open ${api ? neubusWellLogUrl(api) : NEUBUS_WELL_LOGS}, complete the check, open the record whose image file is ${log.id} (${log.description ?? "log"}, ${log.topFt ?? "?"}–${log.bottomFt ?? "?"} ft, run ${log.logDate ?? "date not listed"}), download it, then import it into MineralFlow (scripts/import-well-logs.ts, source trrc_imaged_records_manual).` },
    { channel: "energy_depot", automated: false, requires: CHANNELS.energy_depot.requires, how: `Order the Well Logs images for API ${api ? `${api.slice(2, 5)}-${api.slice(5)}` : "(unknown)"} (file ${log.id}) through Energy-Depot; import the delivered files with source energy_depot and the order number.` },
    { channel: "trrc_records_request", automated: false, requires: CHANNELS.trrc_records_request.requires, how: `Request a copy of well log file ${log.id} for API ${api} from TRRC Central Records.` },
  ];
  routes.push({ channel: "operator", automated: false, requires: CHANNELS.operator.requires,
    how: `Ask the well's current operator of record for the original digital log (LAS or DLIS) and its header, run ${log.logDate ?? "date not listed"}${log.operator ? `; TRRC lists ${log.operator} as the operator that filed it, which may since have changed` : ""}.` });
  return { log, held: null, status: "not_held", routes, interpretation };
}
