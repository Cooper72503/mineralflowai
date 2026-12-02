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
