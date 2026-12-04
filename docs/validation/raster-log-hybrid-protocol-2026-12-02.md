# Hybrid well-log reading (visual metadata + deterministic extraction): protocol (pre-registered 2026-12-02)

Written and committed before any hybrid code exists and before any hybrid run. It adds a metadata layer in front of
the existing digitizer. It does not change the acceptance criteria of
`raster-log-acceptance-criteria-2026-12-02.md` (D1, D2, C1, E1, E2, V1, P1, P2) or the Texas rules of
`raster-log-texas-pairs-protocol-2026-12-02.md`, except where this document makes a rule stricter.

## Why

The counted Kansas run (`raster-log-kgs-results-2026-12-02.md`) showed that depth calibration works (tie RMS median
0.025 ft, lag 0.0 ft wherever the curve was right). Curves failed because of which scale belongs to which curve (37 of 75
attempts), tracks that hold two curves (11), and a ratio curve taken for a resistivity (5). These are reading and
association problems in the log's header and layout, not tracing problems.

## Architecture

1. **Visual proposal (multimodal model).** The model sees images of the log: the scale box above the tracks of each
   depth section, a strip of the log body, and a reduced view of the whole log. It returns metadata only, under a strict
   schema:
   - track boundaries (pixel x-ranges);
   - per curve: name and unit as printed, the printed left and right scale numbers with the pixel box where each is
     printed, linear or logarithmic, line style and colour, and the track(s) it spans;
   - curves that share a track;
   - the depth column's position, and the depth numbers it can see with their pixel positions;
   - depth intervals where a scale, a backup scale or a section changes.

   The schema has no field for a curve value at any depth. The model is told not to estimate values. Anything it
   returns that is not in the schema is discarded.
2. **Deterministic verification.** Every proposal the extraction would use must be confirmed from the pixels by the
   existing deterministic code (rules H1–H7 below). Confirmation failure refuses the curve. The model's own reading of a
   number is never used, even when OCR fails.
3. **Deterministic extraction.** The existing digitizer (`digitizeImage` via `digitizeScanBytes`, streaming TIFF
   decoder, depth calibration, tracer, resampler, QC) runs with the verified track, span and scale. The scale is recorded
   with source "printed scale, located by the visual model and confirmed by OCR".
4. **Unchanged safeguards.** Every existing blocking QC check stays blocking. The validation gate (`extractor_validated`,
   `RASTER_VALIDATION`) stays the only way a digitized curve can enter evaluate_log_interval. All other calculation
   inputs keep refusing scan-derived evidence (`notAnInput`).

## Verification rules (all required)

- **H1 Track.** Each proposed track edge lies within max(4 px, 0.5% of the image width) of a vertical ruling the
  digitizer detected. The proposed track maps to exactly one digitizer track index. Otherwise the curve is refused.
- **H2 Scale numbers.** For each scale end, OCR (the existing tesseract engine with the tight re-read) of the model's
  pixel box, padded by at most its own height, reads the same number as printed. Equality is checked after removing
  spaces and a trailing unit. A disagreement or an unreadable box refuses the curve.
- **H3 Scale kind.** Linear or logarithmic must agree with `gridKind()` of the track's grid where `gridKind()` gives a
  kind. Where it gives none, a logarithmic claim is accepted only if both ends are positive and their ratio is a power
  of ten (at least 10). A linear claim is accepted only if the ends differ.
- **H4 Curve identity.** The proposed curve name appears in OCR text of the same scale box as a whole word. Names are
  matched only as whole words, and a ratio (a name containing "/" between two curve names) never identifies a single
  curve. The requested family must follow from that name and the unit (`curveFamily`). Otherwise the curve is refused.
- **H5 Shared tracks.** When the track holds more than one curve, the requested curve is extracted only if a
  deterministic property separates it from the others in the image: colour on a colour scan (a pixel class within a
  fixed hue tolerance, with the trace QC passing on that class alone), or a line style for which separation is
  implemented and unit-tested. Otherwise `single_curve_in_track` refuses it, as today.
- **H6 Depth.** Depth calibration stays fully deterministic (OCR depth numbers tied to grid lines). The model's depth
  references are used only as a cross-check. If the model places the depth column where the digitizer found no depth
  labels, or reports depth numbers that disagree with the OCR ties by more than the tie tolerance, the curve is refused.
- **H7 Scale changes.** Where the model reports a change of scale, backup or section within the requested window, the
  window is split at the change. Each part needs its own verified scale (H2–H4), and a part that fails is refused, not
  extrapolated. A change the model reports that the digitizer's section detection contradicts refuses the affected
  part.

## Model and configuration

- The vision model is reached through a provider-neutral interface, as the reasoning loop is. A counted run fixes the
  provider, the model id, the prompts, the image sizes and the H1–H7 tolerances in one commit. The results file records
  that commit and the model id.
- A family admitted to `RASTER_VALIDATION.passed` through the hybrid is admitted for that model id and prompt version
  only. Production refuses hybrid metadata from any other model or prompt version until that version is validated in
  turn.
- In an investigation, model cost for metadata counts against the investigation's $5 cap. When the cap is reached,
  metadata is not requested and the digitizer refuses as it does today.

## Data

- **Development.** Only Kansas Geological Survey wells that are neither among the 35 wells of the counted Kansas run nor
  among the development wells listed in the acceptance criteria. No Texas image is used in development, including the
  ODC logs and the 18 Gaines pairs.
- **Kansas evaluation.** The same 75 attempts on the same 35 wells as the counted run, with the same selection and
  harness. Two arms are run on identical inputs:
  - the existing digitizer as on `main` at 54b5aa8 (with the fixes made after the counted run);
  - the hybrid, as frozen.

  The KGS index gives relative scan URLs for 13 attempts. If a documented rule resolves them against the KGS file
  store, it is applied to both arms. Otherwise those attempts fail in both arms. Either way they remain attempts.
- **The Kansas set is no longer blind.** Its failure modes were examined to design this layer, so a Kansas pass makes a
  family a candidate only.
- **Texas held-out evaluation.** The 13 wireline pairs of `docs/welllogs/gaines-san-andres-validation-pairs.csv`, under
  the Texas protocol. No one looks at these files before the hybrid is frozen. They are run exactly once per frozen
  version.

## Decision rule (stricter than before)

- A family enters `RASTER_VALIDATION.passed` only if:
  - **(a)** it meets P1 and P2 in the hybrid Kansas arm; **and**
  - **(b)** the Texas held-out set gives at least 3 usable curves of that family, every one meeting D1, D2, C1, E1, E2
    and V1.
- One usable-but-wrong Texas curve rejects the family.
- Without (b), the family stays out, whatever Kansas shows.
- A family that fails (a) can enter on Texas alone only under P1 and P2 (at least 5 Texas wells). With this Texas set
  that is possible for gamma ray only (8 pairs).
- Refusals never count toward a pass. Their rate and reasons are reported per verification rule.

## Reporting

Per family and per arm: depth alignment (D1, D2), measurement error (C1, E1, E2, in units and % of span), scale
calibration (scale read against the LAS P5–P95, least-squares gain and offset), coverage (V1), and missing or wrongly
identified curves. Also reported, per verification rule:
- how often the model's proposals were rejected;
- for Kansas, whether the accepted scale is consistent with the LAS range.

These are diagnostics and never count. Errors found during a counted run are fixed afterwards and not re-scored. Model
spend for the counted runs is capped at $30 and reported.

## Addendum v2 (pre-registered 2026-12-04, before any v2 counted run): separating curves that share a track

Written and committed with the frozen v2 code, before the v2 counted Kansas run and before anyone looks at a Texas
image. It replaces rule H5 above and changes nothing else:

- The acceptance criteria are unchanged: D1, D2, C1, E1, E2, V1, P1 and P2 of
  `raster-log-acceptance-criteria-2026-12-02.md`.
- The Texas rules are unchanged.
- The decision rule above is unchanged: (a) and (b), with at least 3 usable Texas curves of the family, every one
  meeting every criterion. One usable-but-wrong Texas curve rejects the family.
- H0–H4, H6 and H7 and their tolerances (`TOL`) are unchanged.
- Every existing blocking QC check stays blocking. The validation gate stays the only way in.

### Kansas is now a development set

The v1 counted attempts (the same 75 attempts on the same 35 wells) were used to develop v2:
- they were replayed with the v1 model replies, at no model cost;
- the scale boxes and log bodies of several of their scans were examined to design the legend reading and the separation.

**The v2 Kansas run is therefore not blind.** A v2 Kansas pass is development evidence and makes a family a candidate
only. Admission still requires the Texas held-out set, under (b).

### H5 (v2) Shared tracks

The other curves are those the proposal places in any of the requested curve's tracks, either as curves or in its
shared-track list. With none, H5 passes as before. Otherwise every step below must succeed, or the curve is refused as
`single_curve_in_track`.

1. **Each curve's columns.**
   - The requested curve's span is the one H1 confirmed.
   - Each other curve's tracks are confirmed as H1 confirms the requested curve's: edges on detected rulings, each
     proposed track exactly one digitizer track, and the span contiguous.
2. **Its name.**
   - The scale box is read by the existing OCR, over the columns of all the curves. The band runs from 0.6 in below the
     lowest scale-number row up to max(1.6 in, the rows of the scale numbers plus 0.8 in).
   - Each curve's printed name is found as consecutive whole OCR words inside its own columns. Where several are found,
     the one nearest its scale-number row is used: the H2-confirmed row for the requested curve, the proposed row for
     the others. It must lie within 0.5 in of that row.
3. **Its printed line, from the pixels.** Rows are classified over the curve's columns, inset by 3% of their width at
   each side:
   - blank: ink over less than 1% of the width;
   - solid: ink over at least 90%;
   - broken: at least 6 runs spread over at least 80% of the width, ink 15–85%, and the coefficient of variation of the
     inner run lengths and of the gaps at most 0.35;
   - text: anything else.

   The name's line runs from the centre row of the name's OCR box down to the first blank or line row, at most 0.2 in.
   OCR word boxes are not used for this, since on a noisy scan they take in the rulings and the legend line.
4. **Its legend line.**
   - The rows below the name's line are read as bands of consecutive non-blank rows.
   - The first band within 0.25 in is the legend line when it is at most 0.04 in thick and holds solid rows or broken
     rows, but not both. Its other rows are the blurred edges of the pen line.
   - A first band that is not a line, starts within 0.015 in of the name's line and is no thicker than that is the tail
     of its glyphs, and is passed over. Any other first band refuses the curve.
   - A broken legend's dash and gap are the medians, over its broken rows, of each row's median inner run and gap.
   - **Colour** is measured on a colour scan only:
     - colour, with the circular mean hue, when at least 60% of its ink has a hue (chroma at least 64);
     - black when at most 20% has;
     - unclear otherwise.
   - Two curves whose legend bands overlap in both rows and columns refuse the curve.
5. **The model's readings are proposals.**
   - The line style of every curve where the model gives one must agree with the measured legend. Solid means solid;
     dashed, dotted and dash-dot mean broken.
   - The requested curve's line style must be given.
   - On a colour scan, a colour the model names must be confirmed by the legend:
     - one recognized colour word must lie within 40° of the legend's hue. The words map to hues: red 0°, brown 25°,
       orange 30°, yellow 60°, green 120°, cyan 180°, blue 225°, purple 275°, magenta 310°;
     - black or gray must match a black legend.
   - No word, or several colour words, is not a proposal and is not used.
6. **Colour first.** Colour separates only when the requested curve's colour was proposed and confirmed.
   - The curve's pixel class is ink whose hue lies within 20° of its legend's hue, or ink with no hue for a black
     legend.
   - Another curve stays with it when their classes can overlap: hues less than 40° apart, both black, or either one
     unclear or without colour.
7. **Line style for the rest.**
   - **A solid requested curve** needs every remaining curve broken. It keeps connected pieces at least
     max(4 × the longest remaining dash, 0.3 in) long.
   - **A broken requested curve (dash d)** needs every remaining broken dash to differ from d by a factor of at least
     1.5. It keeps pieces from lo to hi long:
     - lo = √(d × the longest shorter dash), or 0.5 d without one;
     - hi = min(2.5 d, √(d × the shortest longer dash)).
8. **Pieces in the body.**
   - The track's rows are taken as the tracer takes them: vertical grid columns masked and bridged, horizontal grid rows
     skipped. With colour, only the colour class is used.
   - Runs in adjacent rows join when they touch, a masked column next to a run counting as part of it.
   - Across at most 0.04 in of grid rows, runs join within 1 px plus 2 px per skipped row.
   - For a solid style only, a run ending at a masked column joins an earlier run on the other side of that column
     within 0.1 in. A broken curve's own gaps would join its dashes.
   - A piece's length along the line is the longer of two measures: the path through its rows' pixel-weighted centres
     (plus one), or its pixels divided by the pen's thickness. The pen's thickness is the 20th percentile of the widths
     of rows holding a single run.
9. **Trace and QC on the kept pixels alone,** by the existing tracer.
   - **`curve_separated` (new, blocking)** requires a non-empty pixel class. A broken style also needs at least 10 kept
     pieces, with a median length 0.65–1.5 × the legend dash. A solid style needs at least one kept piece.
   - **`curve_traced` (85%, unchanged):** for a broken style, untraced non-grid rows between two traced rows count as
     traced when the two are at most 1.5 × the legend gap apart. These are the curve's own gaps.
   - **`single_curve_in_track`:** the limit for a separated curve is 10% of rows (25% otherwise, unchanged). For a
     broken style, two more things count:
     - the second trace's continuity steps over gaps of up to 1.5 × the longest legend gap of any broken curve in the
       track (distance across and down the page, plus 2 px);
     - a row counts when kept ink lies farther from the trace than hi + 1.5 × gap, the trace being taken within
       1.5 × gap rows above and below.

     The larger of the two counts is used. A solid style keeps only pieces at least 0.3 in long, each continuous on its
     own, so its second trace is measured as before.
   - Values are resampled exactly as before.

These constants are `SEP` in `frontend/lib/geology/ingest/raster-separate.ts`.

### Other changes in v2

- **Images for the model.** On a colour scan, the scale-box image and the body strip are sent in colour, from the hue
  plane of the TIFF decoder. RGB and palette pages have a hue plane; JPEG-coded and bilevel pages do not. The overview
  stays gray. A gray scan gives the same images as v1 (`PREP.colourImages`).
- **Names.**
  - `namedFamily` reads "DELTA-T" and "DELTA TIME" (consecutive words) as sonic. "DELTA" alone is not ("DELTA RHO").
  - The fixes of `57dc34f` made after the v1 run are part of v2: ratio scales, NPOR/CNPOR/TNPH/NPHS, and msec.
- **Prompt version.** The prompt text and the schema are unchanged. The prompt version now hashes
  {PROMPT, PROPOSAL_SCHEMA, PREP, TOL, SEP}, so it changes with the colour images and the separation constants. An
  admission stays keyed to the model id and that version.

### v2 counted Kansas run

- Arm B only. Arm A (54b5aa8) is unchanged, and its v1 numbers stand.
- Same attempts, files, track steps and metrics, with `validate3.mts` unchanged.
- Runner `raster-validation/scripts/hybrid-run-v2.mjs`, outside git. It is a copy of `hybrid-run.mjs` with:
  - a new output directory and a fresh proposal cache (every proposal is asked again);
  - a stop when a model call fails or the budget runs out. Such an attempt would be read without the model, so it is
    not a hybrid reading and is not recorded.
- Model spend for this phase is capped at $30.
- Errors found during the run are fixed afterwards and not re-scored.

### Texas

Unchanged. The 13 wireline pairs are not held: the log library has none of their files. When they arrive, the run is
`frontend/scripts/validate-raster-pairs.ts --arm hybrid` on the frozen v2, once. Its `--kansas-candidates` are the
families that met P1 and P2 in the v2 Kansas arm.

The runner now stops, and records nothing, when a hybrid attempt's model call fails (transport or billing) or the cap
runs out. Such an attempt would be read without the model, so it would not be a reading of the frozen hybrid. A stopped
run is not read. It is started again from the beginning once the model is reachable, and that is the one run.
