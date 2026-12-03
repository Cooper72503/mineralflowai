# Regional layers against later-filed W-2 tops: pre-registered protocol (2 December 2026)

Status: **registered before any result was computed.** This file is committed before the validation script is
run. Nothing below will be changed after results are seen. If a defect is found after the run, the results
document will say so, the fix will be described, and the run will not be re-scored.

## Question

How far is each published EIA structure layer in MineralFlow's regional catalog
(`frontend/lib/geology/regional/sources.ts`) from the formation tops that operators filed with TRRC after
that layer was published?

A top filed after publication cannot have been one of the layer's control points as a filed top. It may still
come from a well whose log the publisher's data vendor picked earlier; the stricter set B below handles that.

This run replaces the 30 November study, which stopped at 34 wells because TRRC's public query apps limit
automated use. It uses only MineralFlow's TRRC bulk store (`~/Mineral-ai-worktrees/bulk-store`, read-only):

- the W-2/G-1 packets of the daily completion files, approvals and submissions 2020-08-31 → 2026-11-29;
- the Full Wellbore (dbf900) filings, file dated 2026-11-24;
- TRRC's county well layers, for locations.

It sends no query to TRRC's public query apps (webapps*.rrc.texas.gov).

A separate earlier bulk run exists (`docs/validation/regional-bulk-results-2026-11-30.json`, commit 8cdae44). It
used different choices:

- daily files read raw;
- independence defined by spud date;
- the latest approved packet as reference.

This run is a separate, pre-registered analysis. It will not be tuned to agree with that run. Both will be cited.

## Layers

All 15 structure layers (`quantity: "top_subsea_ft"`) in `LAYER_SOURCES`, each with its own `publishedOn`:

| Layer group | Publication date |
| --- | --- |
| Midland Wolfcamp A–D | 2020-04-20 |
| Midland Spraberry Upper and Middle | 2021-12-13 |
| Midland Spraberry Lower | 2021-03-05 |
| Delaware Wolfcamp A | 2018-09-04 |
| Delaware Wolfcamp B | 2018-11-29 |
| Avalon, First, Second and Third Bone Spring | 2019-03-25 |
| Delaware Mountain Group | 2019-10-29 |
| Permian Wolfcamp | 2017-12-19 |

The isopach layers are a secondary analysis (see below).

## Population

Every well in the bulk store with at least one formation row whose filed name the layer's own name matching
(`matchFiledName`) assigns to the layer, exact or interpretive. No sampling.

The following rows are excluded and counted:

- a filed depth of zero or less;
- a row marked "not encountered";
- a base pick ("BASE …").

A filing's date is:

- for a completion packet, its submission date (the earliest date TRRC held it; the approval date when no
  submission date is given);
- for a Full Wellbore filing, its filing date.

### Sets

- **A (primary): filed after publication.** Only the well's filings dated after the layer's `publishedOn` are
  used.
- **B (strict): spudded after publication.** Set A, restricted to wells whose spud date (from a completion
  packet) is after `publishedOn`. A well without a spud date is not in B.
- **C (context only, not a validation): filed on or before publication.** It is reported to show how a filing
  that could have been control compares with the rest.

### One pick per well and layer

The pick follows the rules of `frontend/lib/intelligence/formation/picks.ts`, applied to the filings of the set:

1. **R1, within a filing.** The layer's exact names outrank its interpretive names. Among equals, the shallowest
   row wins.
2. **R2, choice of filing.** Take a filing with a filed elevation first. Then prefer a completion packet (it
   states TVD) over a Full Wellbore filing (depth as filed). Then prefer approved over submitted, and finally the
   latest filing.
3. **R3, agreement.** The other filings' picks are compared with the chosen one. A spread over 50 ft marks the
   well "conflicting filings". Such wells are reported separately and in the totals, never dropped.

A well with no filed elevation in the set is excluded and counted.

## Location

The location comes from `bestLocation` (picks.ts), in this order:

1. TRRC's county well layer (NAD83);
2. else the Full Wellbore location (WGS84);
3. else the filing's NAD83/WGS84 coordinates;
4. else the filing's NAD27 coordinates, shifted with the store's fitted NAD27→NAD83 polynomial (RMS 0.93 m).

The source of every location is counted. A well with no location is excluded and counted.

The surface location is used for every well, including horizontal wells. The wellbore profile (from the
packet) is reported so that horizontal and vertical wells can be compared.

## Map value and error

- **Map value.** `valueAt(layer, lng, lat)`, with its status:
  - `interpolated` is the primary set;
  - `extrapolated` is reported separately;
  - `outside` is excluded and counted.
- **Filed subsea** = filed elevation − filed depth. Depth is TVD for a completion packet and the depth as filed
  for a Full Wellbore filing.
- **Error** = map value − filed subsea, in ft. A positive error means the map is shallower than the filing.

## Datum handling

W-2s give the elevation of the ground (GL/GR) or of the rig floor (KB/RKB/DF/RT), but not the reference the
depths were measured from. EIA defines elevation as the drilling-site elevation reference minus TVD.

- No correction is applied.
- Statistics are reported separately for ground-datum filings, rig-datum filings and unknown datum, and pooled.
- Expected effect, stated before the run: ground-datum filings, whose depths are normally from the rig floor,
  will show a more positive error than rig-datum filings, by roughly a rig height (10–30 ft).

## Statistics

The statistics below are computed per layer, for set A (headline), set B and set C:

- n wells;
- bias: mean signed error and median signed error;
- MAE and RMSE;
- P50 and P90 of the absolute error;
- maximum absolute error;
- the count over 500 ft and the count over 1,000 ft.

Quantiles use the nearest-rank rule.

### Breakdowns, set A, interpolated

- by county, reported where n ≥ 10;
- by datum class;
- by name match (exact or interpretive);
- by source dataset (completion packet or Full Wellbore);
- by wellbore profile.

### Robustness, reported beside the full set and never instead of it

- **Screened:** the same statistics after removing errors more than 5 MAD from the median.
- **Declustered:** one value per 1-km cell (the cell median) to discount pads.
- **Bootstrap:** 95% intervals for the median absolute error and the median signed error. The bootstrap
  resamples wells 1,000 times, with seed 20261202.

### Outliers

For each layer, the 10 largest absolute errors in set A, interpolated, are listed. Each entry gives:

- API;
- county;
- filed name, depth, elevation and datum;
- map value and its status;
- whether the well has conflicting filings.

No well is removed from any statistic as an outlier.

## Secondary: isopach layers

Thickness is checked only where the next deeper unit is the next layer in EIA's own sequence:

- Midland: Wolfcamp A→B, B→C and C→D; Spraberry Upper→Middle and Middle→Lower;
- Delaware: Wolfcamp A→B; Avalon→First Bone Spring→Second Bone Spring→Third Bone Spring.

The two rules for a filed thickness:

- Filed thickness = (top of the next unit) − (top of the unit), both from the same chosen filing.
- Both tops must be exact name matches.

The isopach value is read at the surface location. Error = map thickness − filed thickness. Statistics are
computed as above, for set A, interpolated, by layer only.

The other isopachs are not checked: the publisher does not name their "next distinct formation".

## Outputs

- `docs/validation/regional-layer-bulk-results-2026-12-02.md`: every number above. Failures, exclusions and the
  datum split are stated in full.
- `docs/validation/regional-layer-bulk-results-2026-12-02.json`: the same numbers, machine-readable. It holds
  aggregates and the listed outliers only, no well dumps and no lease names.

The script is `frontend/scripts/validate-regional-layers-bulk.ts`.
