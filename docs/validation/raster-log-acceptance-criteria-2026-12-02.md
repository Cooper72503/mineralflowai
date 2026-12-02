# Scanned-log digitizer: pre-registered acceptance criteria (2026-12-02)

Written and committed before any validation run of the TIFF digitizer. These criteria, the well-selection rule and
the comparison method are fixed; they are not changed after results are seen. Results go in a separate file that
reports every number, including failures, against this document.

## What is being validated

`digitizeScan` / `digitize_scanned_log` run on a scanned log image (TIFF preferred, so the TIFF path is exercised),
compared with the original digital measurement of the same logging run (LAS). A curve family may be added to
`RASTER_VALIDATION.passed` only if it meets the family criteria below. Every other family stays `usable: false`.

Curve families are those of `curveFamily()`: `gamma_ray`, `sp`, `neutron`, `sonic`, `resistivity` (density
curves map to `other` and are not validated in this round).

## Truth data and well selection (fixed rule)

Source: Kansas Geological Survey public indexes `ks_elog_scans.txt` and `ks_las_files.txt`, joined on KID = KGS_ID.

A scan/LAS pair is eligible only if all of these hold:

1. The scan is a `.tif` file of at most 100 MB, and the LAS file at most 20 MB.
2. The scan's `LOG_DATE` is 1990 or later, and the LAS header date (`DATE`, or the run date in `~P`/`~W`) is within
   2 days of it. This is how the LAS is shown to be the original digital recording of the same run.
3. The LAS header names no digitizing vendor or process (case-insensitive: `digitiz`, `neuralog`, `raster`, `scanned`,
   `logs online`, `mj systems`, `tgs`, `petroweb`).
4. The scan's `TOOL` field and the LAS curves both carry the family:
   - `gamma_ray`: LAS `GR`/`GRC`/`GAPI` units; scan tool any of gamma ray, neutron, density, induction, sonic, laterolog.
   - `sp`: LAS `SP` (mV); scan tool induction, laterolog or electric log.
   - `neutron`: LAS `NPHI`/`CNPOR`/`NPOR`/`CNL`/`NPHS`/`CNLS`; scan tool contains neutron.
   - `sonic`: LAS `DT`/`DTC`/`AC` (µs/ft); scan tool contains sonic, acoustic or BHC.
   - `resistivity`: LAS deep resistivity `ILD`/`RILD`/`RT`/`LLD`/`RLA5`/`AT90`/`M2R9`/`HDRS`; scan tool induction,
     laterolog or array.
5. Not one of the development wells used to build or tune the digitizer: KIDs 1002911600, 1018923954, 1022043843,
   1025773488, 1026657746, and any other well named in a commit message on `ws/rasterlog` or `ws/tiff`.

Order: eligible pairs are sorted by SHA-256 of the string `"2026-12-02:" + KID` (hex, ascending): a fixed pseudo-random
order nobody chooses. Wells are attempted in that order, one scan per well per family, until 8 wells per family returned
`usable: true` (see below) or 15 wells per family were attempted, whichever comes first. Every attempted well is
reported, including downloads that fail and refusals.

## How each curve is run

- Input: the TIFF bytes as published, page 0 (or the page holding the main log when the file has several; the
  digitizer's own choice is reported).
- Track: the digitizer's own track identification when it gives one; otherwise the API-standard track for the family,
  declared here: `gamma_ray`, `sp` → track 1; `resistivity` → track 2 (span 2 when the grid is logarithmic across
  tracks 2–3); `neutron`, `sonic` → tracks 2–3 (span 2).
- Scale: read on the log by the digitizer (`scale_source: read_on_log`). No scale is supplied from the LAS or by a
  person in the counted runs. A curve whose scale cannot be read is a refusal (`usable: false`).
- Depth: the digitizer's own calibration from depth numbers read on the log.
- Output step 0.5 ft. The LAS is resampled to the same depths by linear interpolation.

"Usable" here means every blocking QC check passed **except** `extractor_validated` (the gate this validation decides).

## Per-curve accuracy (all must hold for the curve to count as correct)

Computed over the depths where the digitized section and the LAS curve both exist. Raw digitized values in the curve's
units: no rescaling, offset or gain correction; the only conversion allowed is a declared unit factor
(v/v ↔ %, ×100).

| Criterion | Measure | Threshold |
|---|---|---|
| D1 depth fit | RMS residual of the depth calibration (tie points read on the log) | ≤ 1.0 ft |
| D2 depth agreement | lag of maximum correlation with the LAS, searched over ±30 ft | \|lag\| ≤ 2.0 ft |
| C1 correlation | Pearson r at zero lag (log10 values for a logarithmic scale) | ≥ 0.90 for gamma_ray, neutron, sonic; ≥ 0.85 for resistivity and sp |
| E1 typical error | median \|digitized − LAS\| as a share of the scale span (`|right − left|`; decades for a log scale) | ≤ 5% |
| E2 large errors | 90th percentile of \|digitized − LAS\| as a share of the scale span | ≤ 12% |
| V1 coverage | share of 0.5 ft depths, where the LAS value lies inside the scale span, that have a digitized value | ≥ 70% |

## Family pass rule

A family passes only if both hold:

- **P1** at least 5 independent wells (distinct KID and API number) returned the family's curve as usable; and
- **P2** every usable curve of that family meets D1, D2, C1, E1, E2 and V1. One usable-but-wrong curve fails the
  family, because downstream tools would interpret it.

Refusals (`usable: false`) do not fail a family, but they do not count toward P1 either. The refusal rate and reasons are
reported. A family that fails P1 only because of refusals is reported as "not enough usable curves", not as a pass.

## Diagnostics that never count

Runs with a scale supplied by hand, or with a track chosen after looking at the result, may be reported in a separate
"diagnostic" table to explain failures. They do not count toward any pass.

## Limits

- Data: public KGS files only, downloaded once into `~/Mineral-ai-worktrees/raster-validation/` (outside git, not
  redistributed); total download for this round at most 2 GB; no TRRC, Neubus or other CAPTCHA-protected source.
- Kansas logs stand in for Texas logs: same vendors, API layouts and scan format (bilevel CCITT G4 TIFF), but a pass here
  is evidence for those layouts, not proof for every Texas scan. Each digitized curve still carries its own QC.
