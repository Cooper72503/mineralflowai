# Hybrid well-log reading v2 (shared-track separation): freeze record and Kansas status (2026-12-04)

## Freeze (written before any v2 counted run)

- Protocol: `raster-log-hybrid-protocol-2026-12-02.md`, **addendum v2**, committed with the frozen code. Acceptance
  criteria unchanged: `raster-log-acceptance-criteria-2026-12-02.md`. The decision rule and the Texas rules are also
  unchanged.
- **Frozen hybrid v2: commit `4031af3bc337eb4865f3db2cc08ad35f4424e859`** (branch `ws/hybrid`).
- Vision model: `anthropic/claude-opus-5-5`, configured as in v1.
- **Prompt version `c73593cc8579`.** It hashes {PROMPT, PROPOSAL_SCHEMA, PREP, TOL, SEP}. The prompt text and the
  schema are those of v1 (`f39d01b441ec`). The version changes because of the colour images (`PREP.colourImages`) and
  the separation constants (`SEP`).
- What v2 changes, against v1 (`a86ebd9`):
  - **H5** separates curves that share a track: the confirmed legend colour first, then the line style. Pieces are kept
    by length, with the new `curve_separated` check, pattern gaps in `curve_traced`, and a 10% limit on
    `single_curve_in_track`. See the addendum.
  - The TIFF decoder can produce a hue plane. The scale-box and body images go to the model in colour on colour scans.
  - "DELTA-T" and "DELTA TIME" name the sonic transit time. The post-v1 fixes of `57dc34f` are included.
  - The Texas runner stops, recording nothing, if the model cannot be used.
- Tests: `frontend/lib/geology/ingest/__tests__/raster-separate.test.ts` (14), plus the existing suites; 118 tests in
  `lib/geology/ingest` pass. They cover:
  - the legend reading;
  - the hue plane;
  - the style classes;
  - the connected pieces;
  - a synthetic shared track 1 read end to end with a stand-in model and real OCR:
    - solid gamma ray apart from a dashed SP;
    - the dashed SP on its own dashes;
    - a contradicted line style refused;
    - a requested curve without a style refused;
    - two solid curves on a gray scan refused;
    - two solid curves on a colour scan separated by confirmed colour;
    - a contradicted colour refused.
- Harness, kept outside git with the KGS files:
  - `raster-validation/scripts/hybrid-run-v2.mjs`, sha256 `05a1f429…eb0632`. It is `hybrid-run.mjs` with:
    - output to `results5/`;
    - a fresh proposal cache `vision-cache-v2/`;
    - spend recorded in `results5/spend-counted.jsonl`, cap $30 (`V2_CAP`);
    - a stop when a model call fails or the budget runs out.
  - `raster-validation/scripts/validate3.mts`, sha256 `e14a42a4…0bb6`, unchanged since the v1 counted run.
- Arm B only. Arm A (54b5aa8) is unchanged, so its v1 numbers stand.
- **Kansas is a development set for v2, not blind.** The v1 attempts were replayed during development (below), and
  scale boxes and bodies of several of their scans were examined. A v2 Kansas pass makes a family a candidate only.
  Admission still needs the Texas held-out set.

## Counted run: blocked on model credits

**The v2 counted Kansas run has not been made.**
- A pre-flight call to the vision model's API on 2026-12-04 was refused: HTTP 400, invalid_request_error, *"Your
  credit balance is too low to access the Anthropic API."*
- The counted run needs fresh proposals for every attempt, because the prompt version changed (about $5 at v1's
  $0.10 per call).
- Per instruction, no other provider was used and no counted attempt was started.
- The runner's guard exists for this case. If credits fail mid-run, an attempt would otherwise be read without the
  model and recorded as a hybrid reading.

When credits are restored, run from `raster-validation/scripts`:

```
for f in gamma_ray sp neutron sonic resistivity; do node hybrid-run-v2.mjs counted B $f > ../results5/counted-B-$f.log 2>&1 & done
```

The run writes `results5/counted-B-<family>.json`. A `results5/STOPPED-*.txt` file means it stopped on the model.
After a stop, remove that family's partial output and run it again from the start. The partial results are not read.

**Model spend in this phase: $0.00.** The pre-flight call was refused before billing, and the development replays
reused v1 replies.

## Development replays (not counted)

These numbers **do not count**:
- they are what v2 was developed on;
- the model was not asked again. Each attempt replays the v1 counted run's model reply for the same images: the gray
  images, keyed as in v1.
- A colour scan would get colour images in the counted run. Its proposal may therefore differ.

The steps match the counted run: the same 75 attempts, files and track steps, with metrics from `validate4.mts`, a
development copy of `validate3.mts` with identical metrics. Medians are over the usable curves.

| Family | Attempts (bare-name, not downloaded) | Separated by H5 | Usable | Usable meeting D1–V1 | Usable failing | D2 median ft | C1 median | E1 median % span | E2 median % span | V1 median | P1 | P2 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gamma_ray | 15 (2) | 6 | 5 | 2 | 3 | 0 | 0.828 | 0.3 | 1.1 | 0.999 | met | **not met** |
| sp | 15 (2) | 10 | 2 | 2 | 0 | 0 | 0.983 / 0.989 | 0.1 / 0.2 | 0.3 / 0.3 | 0.892 / 0.827 | not met | met |
| neutron | 15 (2) | 5 | 0 | 0 | 0 | — | — | — | — | — | not met | — |
| sonic | 15 (4) | 0 | 0 | 0 | 0 | — | — | — | — | — | not met | — |
| resistivity | 15 (3) | 0 | 0 | 0 | 0 | — | — | — | — | — | not met | — |

Against the counted v1 numbers (`raster-log-hybrid-kansas-results-2026-12-02.md`):

| Family | Arm A digitizer 54b5aa8: usable (meeting) | Arm B hybrid v1 a86ebd9: usable (meeting) | v2 development replay: usable (meeting) |
|---|---|---|---|
| gamma_ray | 6 (0) | 1 (1) | 5 (2) |
| sp | 6 (0) | 0 (0) | 2 (2) |
| neutron | 0 | 0 | 0 |
| sonic | 0 | 0 | 0 |
| resistivity | 0 | 0 | 0 |

**On this development replay no family would be a Kansas candidate:**
- gamma ray meets P1 but fails P2, with 3 usable curves missing C1 (see the findings);
- SP has 2 usable curves of the 5 that P1 needs.

Rules. 62 attempts were replayed; 2 had no calibrated section and were never asked.
- **Verified:** 21 proposals passed every rule, against 1 in v1.
- **Refusals per rule** (a proposal can fail several): **H5 33, H4 26, H1 20, H2 2, H3 1, H6 0, H7 0**. v1 had H5 48,
  H4 29, H1 16.
  - H1 rose because the DELTA-T/DELTA TIME names now reach the sonic transit time. Its tracks 2–3 are then proposed as
    one track, so H1 refuses them.
  - Neutron's H4 refusals (NPOR) are gone.
- **The 33 H5 refusals:**
  - 20: span not confirmed (H1), so the curves cannot be separated. These are resistivity 11, sonic 6 and neutron 3.
  - 5: two solid curves on a black-and-white scan, with no confirmed colour. These are gamma ray with caliper or MINMK
    (3), and the transit time with ITT or SPOR (2).
  - 4: a proposed name is not in the scale box's OCR words: "Density Caliper", "Rxo/Rt", "CORRECTION", "COMPENSATED
    NEUTRON".
  - 3: no legend line under a name. The first band below the name is not a line: text, or a legend the scan does
    not show.
  - 1: two dashes within a factor of 1.5 (SP and the micro-log caliper, both 14 px).
  - None was refused because the legend contradicted the model's style or colour.
- **What happened to the 21 curves H5 separated** (gamma ray 6, SP 10, neutron 5):
  - 6 were usable: 4 gamma ray and 2 SP.
  - 1 was refused by H2 before tracing.
  - The trace QC refused 14. A curve can fail several checks:
    - `curve_traced`: SP 8 and neutron 4;
    - `single_curve_in_track`: 4;
    - `off_scale_and_wrap`: 2.
  - **SP and `curve_traced`.** The 8 SP curves trace 65–85% of rows, against the 85% they need. Dashes that touch
    another curve (gamma ray, RXO/RT) join its piece and are dropped. In 4 of the 8 the comparison with the LAS meets
    every criterion anyway: trace coverage 74–85%, r 0.938–0.998, E1 ≤ 0.3%, V1 0.73–0.88. The 85% gate is a safeguard
    and is kept as it is.
  - **Gemini neutron and `single_curve_in_track`.** In 2 Gemini neutron curves, the NPOR dashes (14 px) share tracks
    2–3 with the RHOC dots (8 px). In the body the dots run together into pieces as long as the dashes, and the trace
    followed RHOC (r 0.23 and −0.36). v2's check on kept ink away from the trace refuses both (50–53% of rows). Without
    it they would have passed that check, since the v1 second-trace measure sees no continuous dashed curve. A third
    (r 0.16) is refused by `curve_traced`.

## Findings outside H5 (reported, not fixed)

- **Gamma ray off scale (tracer, affects C1).**
  - 3 gamma-ray curves separated cleanly are usable with E1 0.2–0.3% and E2 0.9–1.2% of span. They still fail C1
    (r 0.575–0.828), because of the 1–4% of rows where the LAS reads above 150 API.
  - There the log is off its 0–150 scale, and the trace reads an in-scale value instead of leaving the row unread.
    Errors reach 290–570 API. One reads 22 where the LAS has 169, which is consistent with a wrapped backup trace.
  - `off_scale_and_wrap` does not catch these rows. The defect is in the existing tracer, not in H5, and it alone makes
    gamma ray fail P2 here.
- **Tracks 2–3 proposed as one track (H1).** For resistivity and the transit time, the model reports tracks 2–3 as one
  track where one grid spans both. H1 refuses them (20 of 62), and H5 never runs. This is the same as v1, and the H1
  rule is unchanged.
- **Ambiguous sonic names (H4).**
  - With DELTA-T and DELTA TIME named sonic, two proposals now hold two sonic names: "DELTA-T" with "SONIC", and "Delta
    Time" with "Sonic Int". `chooseCurve` refuses both as ambiguous.
  - "Sonic Int" is integrated travel time (msec). Excluding time-unit curves before the ambiguity test would be a change
    to H4 and is not made.
- **SP coverage.** See above: the dashes of SP join neighbouring curves where they touch, which caps `curve_traced`.
  Recovering those dashes would need a tracker that follows a dashed curve through a merged piece. This is not
  attempted.
- **Model credits.** The account the product uses has no credit. Until it does, every model-dependent step is blocked:
  - this counted run;
  - the Texas hybrid run;
  - `MINERALFLOW_VISION_PROVIDER=anthropic` in investigations. There, a failed call means a log is read without visual
    metadata, as designed.


## What Texas needs

- **The files.** The 13 Gaines wireline image/LAS pairs of `docs/welllogs/gaines-san-andres-validation-pairs.csv`
  must be in the log library. It holds none of them, so the run cannot start. They are not to be downloaded as part
  of this work.
- **Model credits** on the Anthropic account.
- **The v2 Kansas run first**, so that `--kansas-candidates` names the families that met P1 and P2 in it. On the
  development replay that would be none.
- **Then, once, on the frozen v2** (`4031af3`, prompt `c73593cc8579`), from `frontend/`:

  ```
  MINERALFLOW_VISION_PROVIDER=anthropic npx tsx --env-file=.env.local scripts/validate-raster-pairs.ts --arm hybrid --kansas-candidates <families> --cap 10
  ```

  The result goes to `docs/validation/texas-pairs-results/hybrid-claude-opus-5-5-c73593cc8579/`. The runner refuses to
  overwrite it, and it stops, recording nothing, if the model cannot be used.
- **Admission:**
  - a Kansas candidate needs at least 3 usable Texas curves, every one meeting every criterion;
  - any other family needs at least 5 such Texas wells. Only gamma ray has enough pairs (8).
  - One usable-but-wrong Texas curve rejects the family.
  - Admission itself stays a code change made by a person.

