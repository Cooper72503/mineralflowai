# Master integration — workstreams, ownership, acceptance (2026-11-30)

Lead: integration branch `feat/master-integration` (worktree `~/Mineral-ai-worktrees/integration`).
Each workstream works on its own branch in its own worktree under `~/Mineral-ai-worktrees/`, commits locally,
never pushes, never deploys. The lead merges, integrates, tests and deploys.

Deadline: 2026-12-05 independent assessment of the ODC (San Andres) unit, Gaines County, compared with a
professional geologist's report.

## Rules for everyone

- **Blind benchmark.** Never open, search for, or read Dwight's geologist's report, its calculations or conclusions. Do not open any file
  in `~/Downloads` (or elsewhere) whose name contains ODC, Dwight, geolog*, benchmark or Decision-Record. Do not read
  `benchmarks/` in the repo for ODC answers. Use only independently sourced records.
- **Evidence only.** No fabricated values, no invented calibration parameters, no universal cutoffs. A missing input stops the
  calculation and names what is missing. Regional or analog values are labelled as such.
- **Access.** Do not bypass reCAPTCHA, Cloudflare, logins or rate limits. Do not bulk-query TRRC's public query system
  (webapps*.rrc.texas.gov) — use the TRRC bulk files on mft.rrc.texas.gov already downloaded (paths below). Ask the lead before
  any single download over 500 MB.
- **Reuse.** Do not rebuild calculation engines, connectors, the ledger/gates, the report system or the reasoning loop. Extend.
- **No reserves.** Never call an estimate proved/probable/possible reserves. Classify as in place, technically recoverable,
  historical, screening or forecast.
- **Names.** Reports never print personal names (lease and survey grantee names).
- **Provider neutrality.** Nothing may depend on a specific model provider.
- **Done means:** `cd frontend && npx tsc --noEmit -p . && npx vitest run` passes in your worktree, your work is committed on
  your branch with clear messages, and you report: commits, files changed, tests, validation results, open blockers.

Shared contracts: `frontend/lib/brain/contracts.ts` (lead-owned; ask before changing).
Adapter seams: `frontend/lib/brain/tool-kit.ts` (`bulk`, `scannedLog`, `uploadedLogs`) — lead-owned.
Tool registry: `frontend/lib/brain/tools.ts` already imports every workstream's tool array — do not edit it except as noted.

Data already downloaded (read-only; scratchpad of the lead session):
`/private/tmp/claude-501/-Users-cooperbosher-Mineral-ai/566cdf5f-176a-46e6-bd16-20a66daac7f7/scratchpad/bulk/`
- `cmpl/*.zip` — TRRC Completion Information in Data Format, daily, 2020-08-31 → 2026-11-29 (manual: `cmpl-manual.txt`)
- `fullwb/dbf900.txt.gz` — TRRC Full Wellbore, ASCII, 388 MB (manual: `.../tool-results/webfetch-1796055072045-pc1vko.pdf`, record layouts)
- `fields/olf334*` — TRRC Oil Annual Report Field Tables; `fields/fldtpe.txt.gz` — field names and numbers (manual oga040/oga100k on rrc.texas.gov)
- `wells/well*.zip` — TRRC Well Layers by County (shapefiles; s = surface, b = bottom hole, l = lateral; NAD83 attributes LAT83/LONG83)
- BEG: `../beg/gis-x/` (Ellenburger, Siluro-Devonian, Precambrian structure and control wells, NAD27 Texas North Central LCC), `../beg/xls-links.txt` (core analyses)

## WS1 — Geological data infrastructure (branch `ws/data`)
Owns: `lib/geology/formations.ts`, `lib/geology/depth.ts`, `lib/geology/bulk/**`, `lib/geology/discovery/trrc-bulk-*.ts`,
`lib/geology/regional/**` (catalog/projection additions), `lib/brain/tools-bulk.ts`, `scripts/build-bulk-*.ts`,
`lib/geology/discovery/live-adapters.ts` (add `bulk` only), and in `lib/brain/tools.ts` the `get_completion_records` tool body only,
and in `lib/brain/tools-wells.ts` the field search only.
Acceptance:
1. Canonical formation dictionary (Permian + conventional: Rustler…Ellenburger, Clear Fork members, Spraberry/Wolfcamp benches)
   with aliases, interpretive mappings and a normaliser (remarks, underscores, misspellings). Tests.
2. Depth/datum module producing `DepthPick` (subsea, reference); tests.
3. Bulk store: build script turning the downloaded TRRC files into per-county compressed files (completions with formations,
   perforations, potential tests, elevation/datum, MD/TVD; Full Wellbore subset; field production; field names; well locations),
   and a reader implementing `BulkSources` with lazy per-county loading and a small memory footprint (worker has 1.6 GB RAM).
   Wired as `bulk` in `liveAdapters` when `MINERALFLOW_BULK_DIR` exists.
4. `tools-bulk.ts`: historical wellbore, field production history, formation picks near a point; `get_completion_records`
   serves bulk packets first and falls back to the live query only when bulk has nothing; field search uses the bulk field file.
5. BEG Ellenburger and Siluro-Devonian structure (and control wells) added to the regional catalog with a Lambert Conformal
   Conic inverse and a documented NAD27→NAD83 treatment; tests against independent formulas.
6. Validation: bulk completion records vs the live W-2 PDFs already parsed for the same wells
   (`scratchpad/regional/validation/wells/*.json`): field-by-field agreement report.

## WS2 — Petrophysical intelligence (branch `ws/petro`)
Owns: `lib/engineering/petrophysics-logs.ts` (new), `lib/brain/tools-petro.ts`, `lib/brain/__tests__/petro*.test.ts`,
`lib/geology/ingest/curves.ts` (extensions).
Acceptance:
1. New engine functions (pure, evidence-carrying `Calc` results like petrophysics.ts): gamma-ray index and shale volume
   (linear, Larionov older/Tertiary, Clavier, Steiber), neutron-density porosity with matrix basis, sonic porosity (Wyllie, RHG),
   lithology identification (density–neutron and, with PEF, density–PE) with confidence, water saturation models (Archie,
   Archie with variable m per published calibration, Simandoux, Indonesia), oil saturation only with supporting fluid evidence,
   net reservoir vs net pay, contiguous hydrocarbon-bearing intervals, formation assignment of depths from evidence tops,
   completed vs uncompleted intervals against filed perforations. Every parameter from evidence; no defaults.
2. `evaluate_log_interval` upgraded to the `PetroIntervalEvidence` contract (keep backward-compatible fields).
3. Validation against independently interpreted logs and published examples: (a) published worked examples (cite page),
   (b) at least one openly licensed public dataset with an independent interpretation (e.g. FORCE 2020 lithology labels,
   CC BY 4.0) — no logins, no downloads over 500 MB without asking. Report metrics.

## WS2b — Scanned-log extraction (branch `ws/rasterlog`)
Owns: `lib/geology/ingest/raster-log.ts` (new), `lib/brain/tools-raster.ts`, its tests.
Acceptance: digitize curves from a scanned log page (grid/track detection, depth calibration from the depth track, curve
tracing, scale from header text or explicit evidence), output `DigitizedCurveEvidence` with QC checks and confidence; `usable`
only when blocking QC passes. Header OCR is never treated as curve interpretation. Validate on public wells that have both a
scanned image and a LAS (e.g. Kansas Geological Survey), report error metrics. If accuracy is insufficient, ship with
`usable: false` and report why.

## WS3 — Reservoir engineering (branch `ws/engineering`)
Owns: `lib/brain/tools-engineering.ts`, `lib/brain/__tests__/engineering*.test.ts`, small additions in `lib/engineering/**`
(no rewrites), adapters to `lib/trrc/economics-provider.ts` / `decline-curve.ts` / `eia-pricing.ts` (read-only use).
Acceptance: Brain tools, each returning `EngineeringEvidence` with inputs, units, assumptions (with basis), applicability:
reservoir acreage and boundary (from located wells or published area; method and uncertainty stated), thickness and net pay
aggregation, volumetrics (HCPV, OOIP, per acre-ft), historical depletion and recovery factor, remaining oil in place, material
balance (stops without pressure/PVT), recovery scenarios by process with evidenced recovery factors, EOR screening and
incremental recovery, production forecast (decline), economic screening (economics-provider; every assumption with basis),
sensitivity (one-at-a-time and envelope). Existing `oil_in_place` and `fit_production_decline` keep working. Tests reproduce the
DOE/NETL published values already used in engineering tests.

## WS4 — MineralFlow Brain (branch `ws/brain`)
Owns: `lib/brain/requests.ts`, `investigate.ts`, `gates.ts`, `ledger.ts`, `audit.ts`, `app/api/brain/investigations/**`,
`app/(app)/mineral-finder/BrainEntry.tsx`, `InvestigationView.tsx`, `brain.module.css`.
Acceptance: request kinds for API, lease (district + lease number) and location (lat/lng + radius) with a free-text objective;
the system prompt covers the full investigation (formations, completions, hydrocarbon evidence, rock quality, overlooked pay,
calculation selection, volumes and recovery where supported, development potential, competing interpretations, missing
evidence, recommendation) without a fixed pipeline; gates: no reserves language; a conclusion states which assessment
components were completed (partial ≠ complete reservoir assessment); at least two competing interpretations tested before a
pursue/reject; `record_gap` carries a `DataRequest`. Tests.

## WS5 — Reporting (branch `ws/report`)
Owns: `lib/brain/report/**`, `app/(app)/mineral-finder/ReportView.tsx`, `report.module.css`, report routes.
Acceptance: the report adds geological setting, petrophysical interpretation (tables and log panels for every evaluated
interval), hydrocarbon-bearing intervals, reservoir calculations from `EngineeringEvidence` (inputs, assumptions,
applicability), production analysis, recovery scenarios, economics, development recommendations, data requests, uncertainty,
evidence references — web and PDF, from evidence only, "unavailable" panels with reasons. A fixture with every evidence type
renders to web model and PDF in tests.
