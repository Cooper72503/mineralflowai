# Scanned-log digitizer: Texas San Andres validation protocol (pre-registered 2026-12-02)

Written and committed before any Texas image or LAS file of this set is held or examined. It extends
`raster-log-acceptance-criteria-2026-12-02.md` (the Kansas round) to Texas carbonate logs. The criteria,
thresholds and comparison method are those of the Kansas document, unchanged. Results go in a separate file
that reports every number, including failures and refusals.

## Truth data (fixed list)

The 18 Gaines County San Andres pairs in `docs/welllogs/gaines-san-andres-validation-pairs.csv`: for each, TRRC
lists an image (TIFF) and an LAS file filed for the same well (API) with the same log date. Selected by a fixed
rule (TRRC catalog, county Gaines, field name containing "SAN ANDRES", image and LAS with equal API and log date),
not by looking at any log. None is a well of the ODC unit.

- The 5 pairs TRRC files as "Mud" (mud logs) are not wireline curves and are excluded from the curve criteria.
  They may be reported for depth calibration only (D1), and never count toward a pass.
- The 13 wireline pairs are all used. There is no further selection.

A pair is eligible only if, once the files are held:

1. The LAS header names no digitizing vendor or process (the Kansas rule 3 list).
2. If the LAS header carries a run date, it is within 2 days of the TRRC log date.
3. The image and LAS SHA-256 values are recorded in MineralFlow's log library, with their provenance.

## Curves run

Every family of `curveFamily()` (`gamma_ray`, `sp`, `neutron`, `sonic`, `resistivity`) whose curve is present in
the LAS by the Kansas rule 4 mnemonics is attempted on the image, whatever TRRC's description says (the
description is the category the operator filed under, not the curve list). Track: the digitizer's own
identification, else the API-standard track declared in the Kansas document. Scale read on the log; depth from
the log's own depth numbers; no human-supplied scale, track or depth in a counted run. Output step 0.5 ft; LAS
resampled by linear interpolation.

## Criteria

D1, D2, C1, E1, E2 and V1 exactly as in the Kansas document.

## Decision rule for Texas carbonates

- A family that **passed** the Kansas round stays validated only if every usable Texas curve of that family meets
  all six criteria. One usable-but-wrong Texas curve revokes the family (it is removed from
  `RASTER_VALIDATION.passed`) until a fix is validated on wells not used to make it.
- A family that **did not pass** in Kansas can be validated on Texas data alone only under the Kansas P1 and P2
  rules (at least 5 independent usable wells, every one meeting all criteria).
- Fewer than 3 usable Texas curves of a family is reported as "not enough Texas evidence"; it neither confirms nor
  revokes a Kansas pass.
- Refusals never count toward a pass; their rate and reasons are reported.

## Diagnostics that never count

Scale calibration (least-squares gain and offset of digitized against LAS values; the scale read on the log
against the LAS range), runs with a supplied scale or a track chosen after seeing a result, and mud-log depth
checks are reported separately and never change the gate.

## Limits

The files are obtained by a person through TRRC's imaged-records portal or Energy-Depot; nothing is retrieved
automatically. Thirteen wells from one county are a small sample: a confirmation here is evidence for these
vendors and layouts in Permian carbonates, not proof for every Texas scan. Each digitized curve still carries
its own QC.
