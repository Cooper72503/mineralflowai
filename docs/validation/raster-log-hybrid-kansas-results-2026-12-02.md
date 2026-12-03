# Hybrid well-log reading: counted Kansas run, two arms (2026-12-02)

## Freeze (written before the counted run)

- Protocol: `raster-log-hybrid-protocol-2026-12-02.md` (613f404). Acceptance criteria unchanged:
  `raster-log-acceptance-criteria-2026-12-02.md`.
- **Frozen hybrid: commit `a86ebd9451239ace338f040459012bf1c82f78f7`** (branch `ws/hybrid`). Code in
  `frontend/lib/geology/ingest/log-vision/` and `raster-log.ts`.
- Vision model: `anthropic/claude-opus-5-5`, adaptive thinking, effort high, max 16 000 output tokens, structured
  output with the proposal schema. No server-side fallback: a reply from another model would not be admitted.
- **Prompt version `f39d01b441ec`**. This is the hash of the prompt, the proposal schema, the image preparation and
  the tolerances.
- Image preparation (`PREP`):
  - long edge at most 2576 px, at most 3.6 MP;
  - scale-box image from 2.5 in above the section's first row to 3 in below it;
  - a body strip from the middle of the section;
  - the whole page, reduced.
  - Each image is reduced by an integer block average, so image pixel u maps to working pixel x0 + u·k.
- Tolerances (`TOL`):
  - H1: edge within max(4 px, 0.5% of the image width) of a detected ruling.
  - H2: the box is padded by 0.6 of its own height.
  - H4: the scale-box OCR band ends 0.3 in below the curve's numbers.
  - H6: the column overlaps at least 50%.
  - H7: a section change within max(0.5 in, 3 pixels of the image it was reported in) of a section boundary agrees with
    it. The window starts 0.1 in below scale numbers that lie inside it. The part above a change must be at least 1 in.
- Choices made in the implementation, all at least as strict as the protocol:
  - **Identity (H4).** The curve's name must identify the family on its own (`namedFamily`, whole words). `curveFamily`
    of the name and unit is not enough, because the unit is the model's reading and is not confirmed by OCR. A printed
    unit of another measurement refuses the curve: "SONIC POROSITY" in p.u. is not the transit time.
  - **Several curves of one family.** When several proposed curves name the family, the requested mnemonic (whole word)
    picks one. For resistivity, the mnemonic's depth of investigation picks one ("DEEP" for ILD, LLD, RT …).
  - **H1.** A proposed track must coincide with one digitizer track at both edges. One proposed track spanning two
    digitizer tracks is refused.
  - **H5.** Any other curve the model places in the track refuses the curve. No colour or line-style separation is
    implemented.
  - **H2 scale.** The scale from H2 still has to pass the existing `scale_read` confidence floor (OCR confidence ≥ 80).
  - **H0.** A reply that is not valid under the schema, or is cut off, refuses the curve.
  - **Model unavailable.** A transport failure, a declined request or a spent budget means the log is read exactly as
    without the model.
- Harness, kept outside git with the KGS files:
  - `raster-validation/scripts/hybrid-run.mjs`, sha256 `c1a50e61…e5eb3`;
  - `raster-validation/scripts/validate3.mts`, sha256 `e14a42a4…0bb6`. Its metrics are identical to `validate2.mts` of
    the counted run.
  - Arm A runs the worktree `arm-a-54b5aa8` (detached at `54b5aa820bba`). Arm B runs `ws/hybrid` at the frozen commit.
- Both arms take identical steps per attempt: the digitizer's own track identification (`track: 0`), then the
  API-standard track if no track was identified. Each attempt uses the same scan and LAS files as the counted run.
- Relative scan URLs: no documented rule resolves the 13 bare file names in the KGS index against the KGS file store.
  Those attempts fail in both arms and remain attempts.
- Model spend cap for the counted runs: $30. Development spend (Kansas wells outside the counted 35 and the
  acceptance-criteria development wells; no Texas image): $1.02 over 10 calls.

## Results

### Verdict

**No family is a Kansas candidate. Both arms fail every family.**

- **Arm B (the frozen hybrid)** returned one usable curve in 75 attempts. It meets every criterion:
  - gamma ray, KGS 1002953181, Eli Wireline 1998;
  - scale 0–150 confirmed by OCR (confidence 97 and 96);
  - D1 0.13 ft, D2 0.5 ft, r 0.925, E1 4.2% of span, E2 10.8%, V1 1.0;
  - the LAS P5–P95 (14.4–83.9) lies inside the scale; gain 1.01, offset 1.95.

  Arm B returned no usable-but-wrong curve. P1 needs 5 usable wells, so gamma ray fails P1.
- **Arm A (the existing digitizer at 54b5aa8)** returned 12 usable curves: 6 gamma ray and 6 SP. None meets the
  criteria.
  - 10 of the 12 used the scale printed for the RXO/RT ratio (−160 to 40):
    - for gamma ray that is the right trace on the wrong scale (E1 about 70% of span);
    - for SP, r is 0.09–0.52.
  - Of the other two:
    - one gamma ray (0–150) has r 0.53 and E2 36%;
    - one SP (−100 to 100) has r 0.33 and E1 55%.
  - The validation gate (`extractor_validated`) kept all 12 out of every downstream tool.
- The hybrid did what it was designed to do. It refused rather than guess, and its one accepted scale was right. But it
  refuses almost everything (see below), so it cannot pass P1 on these logs.
- The Texas held-out set therefore has no Kansas candidate to confirm. Under the decision rule:
  - a family can enter on Texas alone only with at least 5 Texas wells, all meeting every criterion;
  - with the 13 wireline pairs, only gamma ray (8 pairs) could do that.

### Per family and arm

Every attempt is counted. Refusals, the 13 bare-file-name download failures and the attempts with no calibrated section
count as attempts that are not usable. Medians are over the usable curves only.

| Family | Arm | Attempted | Usable | Usable meeting D1–V1 | Usable but wrong curve | D1 median ft | \|D2\| median ft | C1 median | E1 median % span | E2 median % span | V1 median | P1 | P2 | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gamma_ray | A digitizer (54b5aa8) | 15 | 6 | 0 | 0 | 0.02 | 0 | 0.768 | 71.6 | 75.6 | 1 | met | not met | FAIL — P2 (6 usable curve(s) miss the accuracy criteria) |
| gamma_ray | B hybrid (a86ebd9) | 15 | 1 | 1 | 0 | 0.13 | 0.5 | 0.925 | 4.2 | 10.8 | 1 | not met | met | FAIL — P1 not met (1 usable of ≥5 required) |
| sp | A digitizer (54b5aa8) | 15 | 6 | 0 | 5 | 0.02 | 0 | 0.325 | 18 | 36.2 | 0.998 | met | not met | FAIL — P2 (6 usable curve(s) miss the accuracy criteria) |
| sp | B hybrid (a86ebd9) | 15 | 0 | 0 | 0 | — | — | — | — | — | — | not met | — | FAIL — P1 not met (0 usable of ≥5 required) |
| neutron | A digitizer (54b5aa8) | 15 | 0 | 0 | 0 | — | — | — | — | — | — | not met | — | FAIL — P1 not met (0 usable of ≥5 required) |
| neutron | B hybrid (a86ebd9) | 15 | 0 | 0 | 0 | — | — | — | — | — | — | not met | — | FAIL — P1 not met (0 usable of ≥5 required) |
| sonic | A digitizer (54b5aa8) | 15 | 0 | 0 | 0 | — | — | — | — | — | — | not met | — | FAIL — P1 not met (0 usable of ≥5 required) |
| sonic | B hybrid (a86ebd9) | 15 | 0 | 0 | 0 | — | — | — | — | — | — | not met | — | FAIL — P1 not met (0 usable of ≥5 required) |
| resistivity | A digitizer (54b5aa8) | 15 | 0 | 0 | 0 | — | — | — | — | — | — | not met | — | FAIL — P1 not met (0 usable of ≥5 required) |
| resistivity | B hybrid (a86ebd9) | 15 | 0 | 0 | 0 | — | — | — | — | — | — | not met | — | FAIL — P1 not met (0 usable of ≥5 required) |

### Model spend

- Counted runs: **$4.36** over 43 paid calls, within the $30 cap. 17 more attempts reused a proposal already obtained
  for the same images: the same scan and section, asked for another family.
- Development: $1.02 over 10 calls.
- Total: $5.38.
- After 9 arm-B attempts the arm was restarted as five parallel processes, one per family. The attempt then in progress
  was run again from the start. If its model call was already in flight it may have been billed without being recorded;
  at most one call, about $0.12.

### Visual metadata: rejections per rule and proposal diagnostics

The model was asked, or its proposal reused, for 60 of the 75 attempts. The other 15 were never asked:
- 13 have bare file names in the KGS index, so no scan was downloaded;
- 2 had no calibrated section, and the layer is never asked about an uncalibrated log.

All 60 replies were valid under the schema (H0 0). One was verified. Proposals refused by each rule (a proposal can
fail several): **H5 48, H4 29, H1 16, H2 2, H3 1, H6 0, H7 0**.

Failing combinations:

| Rules that refused | Proposals |
|---|---|
| H5 only | 29 |
| H1, H4, H5 | 14 |
| H4 only | 9 |
| H4, H5 | 4 |
| H2, H5 | 1 |
| H1, H4 | 1 |
| H1, H2, H3, H4 | 1 |
| none (verified) | 1 |

H7 split the window in 15 proposals. It left out scale-box rows inside the detected section in 14.


Proposal diagnostics per family:

| Family | Attempts with a proposal | Valid under the schema | Proposal names the requested curve | Tracks proposed (median) | Chosen curve spans 2+ tracks | Proposal reports shared tracks | Proposal reports changes | Scale numbers confirmed by OCR (H2 pass) | OCR read a different number (H2) |
|---|---|---|---|---|---|---|---|---|---|
| gamma_ray | 13 | 13 | 13 | 2 | 0 | 13 | 5 | 13 | 0 |
| sp | 12 | 12 | 12 | 2 | 0 | 12 | 3 | 12 | 0 |
| neutron | 12 | 12 | 11 | 3 | 8 | 12 | 12 | 10 | 1 |
| sonic | 11 | 11 | 5 | 2 | 3 | 11 | 5 | 4 | 1 |
| resistivity | 12 | 12 | 11 | 2 | 0 | 12 | 1 | 11 | 0 |

What the rule counts show:

- **H5 (shared tracks) decides the result.**
  - On these Kansas logs:
    - gamma ray shares track 1 with SP, RXO/RT or caliper;
    - the deep, medium and shallow resistivities share tracks 2–3;
    - neutron shares with density, PE and tension;
    - the transit time shares with sonic porosity.
  - 29 proposals failed H5 and nothing else. In every one, the track, the OCR-confirmed scale numbers, the scale kind,
    the name, the depth cross-check and the scale changes all passed.
  - The protocol allows those curves only if a deterministic property separates them. Here that would be line style,
    since almost all scans are black and white. Line-style separation is not implemented, so they are refused as
    `single_curve_in_track`.
  - This is the one change that could move the hybrid's result. It needs its own implementation, unit tests and a new
    frozen version.
- **H1 (16).**
  - 11 resistivity and 3 neutron proposals report tracks 2 and 3 as one track where one grid or one scale spans both,
    despite the prompt. The digitizer splits them at the ruling, so the proposed track matches none of its tracks and
    the curve is refused.
  - In 2 sonic proposals the curve chosen was "Sonic Int", integrated travel time printed over the depth column. It had
    no track, so H1 refused it. After the run the unit guard was made to exclude it outright (msec is not a transit-time
    unit).
- **H4 (29).**
  - 16 follow from H1: with the span not confirmed, there is no scale box to read.
  - 8 had no proposed name that identifies the family on its own. 6 of these are sonic logs that call the transit time
    "DELTA TIME" or "DELTA-T", which the name list does not hold. "DELTA" alone would be unsafe ("DELTA RHO" is the
    density correction).
  - 3 neutron proposals name the curve "NPOR" or "CNPOR". `curveFamily` did not know these names, so H4 found family
    "other". Fixed after the run.
  - 2 names were not found in the OCR text of the scale box.
- **H2 (2).** OCR read a different number from the one the model said is printed. In one, the minus sign of "-0.1" was
  dropped. The model's own reading is never used, so the curve is refused.
- **Accepted scales.** 1 of 1 lies around the LAS P5–P95.

### Arm A against the first counted run

Arm A is the digitizer as merged on main (54b5aa8), with the fixes made after the first counted run. It is not the
digitizer of that run (0b1950f), so its numbers differ:

| Family | Usable at 0b1950f | Usable at 54b5aa8 |
|---|---|---|
| gamma ray | 1 | 6 |
| SP | 1 | 6 |
| resistivity | 5 (all wrong) | 0 |

The ratio-name fix stopped the RXO/RT scale from being read as a resistivity scale. A ratio label then named no family,
so `scale_box_names_curve` no longer refused the RXO/RT scale above track 1. Gamma ray and SP took it as their own.

### Bugs found in this run

These were fixed afterwards and are **not re-scored**.

- `57dc34f`:
  - a scale printed for a ratio (RXO/RT, RxoRt) now fails `scale_box_names_curve`;
  - `curveFamily` knows NPOR, CNPOR, TNPH and NPHS;
  - the hybrid's unit guard classes msec as time.
- `f97c8e0`: the Texas runner records the commit it ran.
- The Kansas numbers above are those of the frozen version (`a86ebd9`) and of 54b5aa8.

### Per-family detail (both arms, every attempt)

Columns are as in the first counted run:
- **D1:** RMS residual of the depth calibration over its tie points.
- **D2:** lag of best correlation with the LAS (±30 ft).
- **C1:** Pearson r at zero lag (log10 for log scales).
- **E1 / E2:** median / 90th-percentile absolute error, in curve units and as a share of the scale span.
- **V1:** coverage.
- **Scale used vs LAS P5–P95** and **Gain, offset:** diagnostics.

**Track via** is the digitizer's own identification, or the API-standard track after it.

**Visual metadata** (arm B) gives:
- the outcome, the curve the proposal names, the rules that refused it and the call's cost;
- "cached" when the proposal was reused;
- "not asked" when the model was not asked.

Raw per-attempt JSON is in `raster-validation/results3/` (outside git, with the KGS files).

#### gamma ray

**Arm A** (existing digitizer at 54b5aa8): attempted 15, usable 6, usable meeting every criterion 0, usable but wrong curve 0. FAIL — P2 (6 usable curve(s) miss the accuracy criteria).

| KGS well | Logger, date | Track via | Usable | D1 tie RMS ft | D2 lag ft | C1 r | E1 median (units / % span) | E2 P90 (units / % span) | V1 coverage | Scale used vs LAS P5–P95 | Gain, offset | Refusal / failed checks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1044861914 | Schlumberger, 09-Jul-2014 | API-standard track=1 | no | 0 | 0 | — | — / —% | — / —% | 0 | 81–-5298 vs — (×100) | —, — | scale_read, single_curve_in_track |
| 1043948745 | Log-Tech, 04-Sep-2011 | API-standard track=1 | **yes** | 0.03 | 0 | 0.821 | 145.62 / 72.8% | 152.28 / 76.1% | 1 | -160–40 vs 21.134–108.572 (×1) | 0.9, -139.13 | **fails C1,E1,E2** |
| 1044262284 | Pioneer Energy Services, 17-Jun-2013 | API-standard track=1 | **yes** | 0.02 | 0 | 0.768 | 136.05 / 68% | 150.58 / 75.3% | 0.879 | -160–40 vs 27.667–135.75 (×1) | 0.78, -121.06 | **fails C1,E1,E2** |
| 1053412210 | Midwest Wireline, 04-Dec-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1053392775 | Eli Wireline Services, 03-Sep-2023 | own track identification | no | 0 | 0 | 0.524 | 0.34 / 0.2% | 1.76 / 1.2% | 0.983 | 0–150 vs 23.448–120.228 (×1) | 0.38, 33.52 | scale_read |
| 1053226300 | Halliburton, 16-Mar-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1033431725 | Log-Tech, 08-Sep-2005 | own track identification | **yes** | 0.01 | -0.5 | 0.534 | 9.51 / 6.3% | 53.95 / 36% | 0.928 | 0–150 vs 44.66–136.068 (×1) | 0.39, 64.36 | **fails C1,E1,E2** |
| 1042905437 | Log-Tech, 27-Oct-2010 | API-standard track=1 | **yes** | 0.03 | 0.5 | 0.656 | 144.58 / 72.3% | 161.19 / 80.6% | 1 | -160–40 vs 19.694–118.232 (×1) | 0.61, -124.42 | **fails C1,E1,E2** |
| 1044880964 | Pioneer Energy Services, 22-Sep-2014 | API-standard track=1 | **yes** | 0.02 | 0 | 0.843 | 145.51 / 72.8% | 152.61 / 76.3% | 1 | -160–40 vs 19.72–111.105 (×1) | 0.92, -139.52 | **fails C1,E1,E2** |
| 1042767737 | Log-Tech, 07-Sep-2010 | API-standard track=1 | no | 0.04 | 3.5 | 0.618 | 150.54 / 75.3% | 154.48 / 77.2% | 0.292 | -160–40 vs 16.868–151.909 (×1) | 0.67, -122.28 | off_scale_and_wrap |
| 1044261735 | Gemini Wireline, 26-Jul-2013 | API-standard track=1 | no | 0 | 0 | 0.646 | 43.74 / 437.4% | 78.01 / 780.1% | 0 | 6–16 vs 25.127–110.176 (×1) | 0.03, 8 | scale_read |
| 1002953181 | Eli Wireline Services, 02-Dec-1998 | API-standard track=1 | no | 0.13 | — | — | — | — | — | none vs —  | — | scale_read |
| 1038452251 | Log-Tech, 05-Dec-2008 | API-standard track=1 | no | 0.03 | — | — | — | — | — | none vs —  | — | scale_read |
| 1044254162 | Pioneer Energy Services, 20-Jun-2013 | API-standard track=1 | **yes** | 0.02 | 0 | 0.796 | 143.22 / 71.6% | 151.26 / 75.6% | 1 | -160–40 vs 23.21–117.188 (×1) | 0.79, -129.65 | **fails C1,E1,E2** |
| 1006145505 | BPB Instruments, 06-May-1997 | API-standard track=1 | no | 0.52 | — | — | — | — | — | none vs —  | — | scale_read, off_scale_and_wrap |

Refusals by failed check (a refusal can fail several): scale_read 6; scan download failed (bare file name in the KGS index) 2; off_scale_and_wrap 2; single_curve_in_track 1.
Missing curves (not returned usable): 9 of 15; misidentified (usable but r < 0.5 or negative): 0.

**Arm B** (frozen hybrid a86ebd9, claude-opus-5-5, prompt f39d01b441ec): attempted 15, usable 1, usable meeting every criterion 1, usable but wrong curve 0. FAIL — P1 not met (1 usable of ≥5 required).

| KGS well | Logger, date | Track via | Usable | D1 tie RMS ft | D2 lag ft | C1 r | E1 median (units / % span) | E2 P90 (units / % span) | V1 coverage | Scale used vs LAS P5–P95 | Gain, offset | Visual metadata | Refusal / failed checks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1044861914 | Schlumberger, 09-Jul-2014 | own track identification | no | 0 | — | — | — | — | — | none vs —  | — | refused "Gamma Ray (GR)"; refused by H5; $0.098 | visual_H5_single_curve |
| 1043948745 | Log-Tech, 04-Sep-2011 | own track identification | no | 0.03 | — | — | — | — | — | none vs —  | — | refused "Gamma Ray"; refused by H5; $0.099 | visual_H5_single_curve |
| 1044262284 | Pioneer Energy Services, 17-Jun-2013 | own track identification | no | 0.02 | — | — | — | — | — | none vs —  | — | refused "Gamma Ray"; refused by H5; $0.101 | visual_H5_single_curve |
| 1053412210 | Midwest Wireline, 04-Dec-2023 |  | no | — | — | — | — | — | — | none vs —  | — | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1053392775 | Eli Wireline Services, 03-Sep-2023 | own track identification | no | 0 | — | — | — | — | — | none vs —  | — | refused "GAMMA RAY"; refused by H5; $0.108 | visual_H5_single_curve |
| 1053226300 | Halliburton, 16-Mar-2023 |  | no | — | — | — | — | — | — | none vs —  | — | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1033431725 | Log-Tech, 08-Sep-2005 | own track identification | no | 0.01 | — | — | — | — | — | none vs —  | — | refused "Gamma Ray"; refused by H5; $0.094 | visual_H5_single_curve |
| 1042905437 | Log-Tech, 27-Oct-2010 | own track identification | no | 0.03 | — | — | — | — | — | none vs —  | — | refused "Gamma Ray"; refused by H5; $0.106 | visual_H5_single_curve |
| 1044880964 | Pioneer Energy Services, 22-Sep-2014 | own track identification | no | 0.02 | — | — | — | — | — | none vs —  | — | refused "Gamma Ray"; refused by H5; $0.108 | visual_H5_single_curve |
| 1042767737 | Log-Tech, 07-Sep-2010 | own track identification | no | 0.04 | — | — | — | — | — | none vs —  | — | refused "Gamma Ray"; refused by H5; $0.098 | visual_H5_single_curve |
| 1044261735 | Gemini Wireline, 26-Jul-2013 | own track identification | no | 0 | — | — | — | — | — | none vs —  | — | refused "GR"; refused by H5; $0.106 | visual_H5_single_curve |
| 1002953181 | Eli Wireline Services, 02-Dec-1998 | own track identification | **yes** | 0.13 | 0.5 | 0.925 | 6.29 / 4.2% | 16.15 / 10.8% | 1 | 0–150 vs 14.392–83.877 (×1) | 1.01, 1.95 | verified "GAMMA-RAY"; $0.083 | meets D1–V1 |
| 1038452251 | Log-Tech, 05-Dec-2008 | own track identification | no | 0.03 | — | — | — | — | — | none vs —  | — | refused "Gamma Ray"; refused by H5; $0.088 | visual_H5_single_curve |
| 1044254162 | Pioneer Energy Services, 20-Jun-2013 | own track identification | no | 0.02 | — | — | — | — | — | none vs —  | — | refused "Gamma Ray"; refused by H5; $0.106 | visual_H5_single_curve |
| 1006145505 | BPB Instruments, 06-May-1997 | own track identification | no | 0.52 | — | — | — | — | — | none vs —  | — | refused "PNS GAMMA RAY"; refused by H4; $0.095 | visual_H4_curve_identity |

Refusals by failed check (a refusal can fail several): visual_H5_single_curve 11; scan download failed (bare file name in the KGS index) 2; visual_H4_curve_identity 1.
Missing curves (not returned usable): 14 of 15; misidentified (usable but r < 0.5 or negative): 0.

Visual metadata: the model was asked about (or a cached proposal reused for) 13 of 15 attempts; verified 1, refused 12. Proposals refused by rule (a proposal can fail several): H0 0, H1 0, H2 0, H3 0, H4 1, H5 11, H6 0, H7 0. Accepted scales consistent with the LAS P5–P95 (both inside the scale span): 1 of 1 with values.

#### sp

**Arm A** (existing digitizer at 54b5aa8): attempted 15, usable 6, usable meeting every criterion 0, usable but wrong curve 5. FAIL — P2 (6 usable curve(s) miss the accuracy criteria).

| KGS well | Logger, date | Track via | Usable | D1 tie RMS ft | D2 lag ft | C1 r | E1 median (units / % span) | E2 P90 (units / % span) | V1 coverage | Scale used vs LAS P5–P95 | Gain, offset | Refusal / failed checks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1043948745 | Log-Tech, 04-Sep-2011 | API-standard track=1 | **yes** | 0.03 | 0 | 0.416 | 45.33 / 22.7% | 72.5 / 36.2% | 0.998 | -160–40 vs -83.471–-30.285 (×1) | 0.84, -43.88 | **fails C1,E1,E2** |
| 1044262284 | Pioneer Energy Services, 17-Jun-2013 | API-standard track=1 | **yes** | 0.02 | 0 | 0.52 | 36.05 / 18% | 64.14 / 32.1% | 0.909 | -160–40 vs -114.537–-30.799 (×1) | 1, 10.5 | **fails C1,E1,E2** |
| 1053412210 | Midwest Wireline, 04-Dec-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1053392775 | Eli Wireline Services, 03-Sep-2023 | API-standard track=1 | no | 0 | -0.5 | 0.346 | 148.96 / 49.7% | 219.78 / 73.3% | 0.998 | -250–50 vs -26.959–56.186 (×1) | 0.79, -139.86 | scale_read |
| 1044889893 | Gemini Wireline, 06-Oct-2014 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1042905437 | Log-Tech, 27-Oct-2010 | API-standard track=1 | **yes** | 0.03 | 28 | 0.085 | 31.4 / 15.7% | 84.83 / 42.4% | 1 | -160–40 vs -175.242–-40.334 (×1) | 0.08, -78.7 | **fails D2,C1,E1,E2** |
| 1044880964 | Pioneer Energy Services, 22-Sep-2014 | API-standard track=1 | **yes** | 0.02 | 1.5 | 0.41 | 37.9 / 19% | 65.83 / 32.9% | 0.999 | -160–40 vs -91.524–-45.144 (×1) | 1.08, -21.9 | **fails C1,E1,E2** |
| 1042767737 | Log-Tech, 07-Sep-2010 | API-standard track=1 | no | 0.04 | 3.5 | 0.659 | 229.13 / 114.6% | 291.64 / 145.8% | 0 | -160–40 vs -337.045–-242.43 (×1) | 1.25, 304.08 | off_scale_and_wrap |
| 1044261735 | Gemini Wireline, 26-Jul-2013 | own track identification | **yes** | 0.01 | 0 | 0.325 | 109.58 / 54.8% | 138.93 / 69.5% | 0.992 | -100–100 vs 56.803–99.43 (×1) | 0.9, -94.65 | **fails C1,E1,E2** |
| 1038452251 | Log-Tech, 07-Dec-2008 | API-standard track=1 | no | 0.03 | — | — | — | — | — | none vs —  | — | scale_read |
| 1044254162 | Pioneer Energy Services, 20-Jun-2013 | API-standard track=1 | **yes** | 0.02 | 0 | 0.18 | 28.93 / 14.5% | 73.75 / 36.9% | 0.999 | -160–40 vs -129.027–-46.23 (×1) | 0.25, -58.22 | **fails C1,E1,E2** |
| 1044564365 | Cornish, 28-Jun-2013 | API-standard track=1 | no | 0 | — | — | — | — | — | none vs —  | — | scale_read |
| 1039802375 | Superior Well Services, 11-May-2009 | API-standard track=1 | no | 0.02 | -24.5 | -0.396 | 140.86 / 70.4% | 197.83 / 98.9% | 1 | 250–50 vs -5.843–73.49 (×1) | -0.63, 191.1 | scale_read |
| 1031315849 | Cornish, 03-Jun-2004 | own track identification | no | — | — | — | — | — | — | none vs —  | — | log_body_found |
| 1051671013 | Eli Wireline Services, 12-Jul-2020 | API-standard track=1 | no | 0 | 0.5 | 0.598 | 18.49 / 12.3% | 54.25 / 36.2% | 0.981 | 0–150 vs -6.401–54.282 (×1) | 0.83, 26.36 | scale_box_names_curve |

Refusals by failed check (a refusal can fail several): scale_read 4; scan download failed (bare file name in the KGS index) 2; off_scale_and_wrap 1; log_body_found 1; scale_box_names_curve 1.
Missing curves (not returned usable): 9 of 15; misidentified (usable but r < 0.5 or negative): 5.

**Arm B** (frozen hybrid a86ebd9, claude-opus-5-5, prompt f39d01b441ec): attempted 15, usable 0, usable meeting every criterion 0, usable but wrong curve 0. FAIL — P1 not met (0 usable of ≥5 required).

| KGS well | Logger, date | Track via | Usable | D1 tie RMS ft | D2 lag ft | C1 r | E1 median (units / % span) | E2 P90 (units / % span) | V1 coverage | Scale used vs LAS P5–P95 | Gain, offset | Visual metadata | Refusal / failed checks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1043948745 | Log-Tech, 04-Sep-2011 | own track identification | no | 0.03 | — | — | — | — | — | none vs —  | — | refused "SP"; refused by H5; cached | visual_H5_single_curve |
| 1044262284 | Pioneer Energy Services, 17-Jun-2013 | own track identification | no | 0.02 | — | — | — | — | — | none vs —  | — | refused "SP"; refused by H5; cached | visual_H5_single_curve |
| 1053412210 | Midwest Wireline, 04-Dec-2023 |  | no | — | — | — | — | — | — | none vs —  | — | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1053392775 | Eli Wireline Services, 03-Sep-2023 | own track identification | no | 0 | — | — | — | — | — | none vs —  | — | refused "SP"; refused by H5; $0.101 | visual_H5_single_curve |
| 1044889893 | Gemini Wireline, 06-Oct-2014 |  | no | — | — | — | — | — | — | none vs —  | — | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1042905437 | Log-Tech, 27-Oct-2010 | own track identification | no | 0.03 | — | — | — | — | — | none vs —  | — | refused "SP"; refused by H5; cached | visual_H5_single_curve |
| 1044880964 | Pioneer Energy Services, 22-Sep-2014 | own track identification | no | 0.02 | — | — | — | — | — | none vs —  | — | refused "SP"; refused by H5; cached | visual_H5_single_curve |
| 1042767737 | Log-Tech, 07-Sep-2010 | own track identification | no | 0.04 | — | — | — | — | — | none vs —  | — | refused "SP"; refused by H5; cached | visual_H5_single_curve |
| 1044261735 | Gemini Wireline, 26-Jul-2013 | own track identification | no | 0.01 | — | — | — | — | — | none vs —  | — | refused "SP"; refused by H5; $0.086 | visual_H5_single_curve |
| 1038452251 | Log-Tech, 07-Dec-2008 | own track identification | no | 0.03 | — | — | — | — | — | none vs —  | — | refused "SP"; refused by H5; $0.103 | visual_H5_single_curve |
| 1044254162 | Pioneer Energy Services, 20-Jun-2013 | own track identification | no | 0.02 | — | — | — | — | — | none vs —  | — | refused "SP"; refused by H5; cached | visual_H5_single_curve |
| 1044564365 | Cornish, 28-Jun-2013 | own track identification | no | 0 | — | — | — | — | — | none vs —  | — | refused "SP"; refused by H5; $0.098 | visual_H5_single_curve |
| 1039802375 | Superior Well Services, 11-May-2009 | own track identification | no | 0.02 | — | — | — | — | — | none vs —  | — | refused "SP"; refused by H5; $0.096 | visual_H5_single_curve |
| 1031315849 | Cornish, 03-Jun-2004 | own track identification | no | — | — | — | — | — | — | none vs —  | — | not asked (no calibrated section) | log_body_found |
| 1051671013 | Eli Wireline Services, 12-Jul-2020 | own track identification | no | 0 | — | — | — | — | — | none vs —  | — | refused "SP"; refused by H5; $0.122 | visual_H5_single_curve |

Refusals by failed check (a refusal can fail several): visual_H5_single_curve 12; scan download failed (bare file name in the KGS index) 2; log_body_found 1.
Missing curves (not returned usable): 15 of 15; misidentified (usable but r < 0.5 or negative): 0.

Visual metadata: the model was asked about (or a cached proposal reused for) 12 of 15 attempts; verified 0, refused 12. Proposals refused by rule (a proposal can fail several): H0 0, H1 0, H2 0, H3 0, H4 0, H5 12, H6 0, H7 0. Accepted scales consistent with the LAS P5–P95 (both inside the scale span): 0 of 0 with values.

#### neutron

**Arm A** (existing digitizer at 54b5aa8): attempted 15, usable 0, usable meeting every criterion 0, usable but wrong curve 0. FAIL — P1 not met (0 usable of ≥5 required).

| KGS well | Logger, date | Track via | Usable | D1 tie RMS ft | D2 lag ft | C1 r | E1 median (units / % span) | E2 P90 (units / % span) | V1 coverage | Scale used vs LAS P5–P95 | Gain, offset | Refusal / failed checks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1053392775 | Eli Wireline Services, 03-Sep-2023 | API-standard track=2 span=2 | no | 0 | 0.5 | 0.2 | 5.76 / 28.8% | 12.98 / 64.9% | 0.983 | 30–10 vs 2.18–25.948 (×1) | 0.06, 16.04 | scale_read, single_curve_in_track |
| 1053226300 | Halliburton, 16-Mar-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1044889893 | Gemini Wireline, 06-Oct-2014 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1044261735 | Gemini Wireline, 26-Jul-2013 | API-standard track=2 span=2 | no | 0 | -20.5 | -0.251 | 16.77 / 41.9% | 24.95 / 62.4% | 1 | 70–30 vs 8.359–28.303 (×1) | -0.11, 37.01 | scale_read, single_curve_in_track |
| 1002953181 | Eli Wireline Services, 02-Dec-1998 | API-standard track=2 span=2 | no | 0.1 | — | — | — | — | — | none vs —  | — | depth_labels_read, scale_read |
| 1044833269 | Weatherford, 27-May-2014 | API-standard track=2 span=2 | no | 0.02 | 0 | 0.26 | 4.33 / 433.1% | 4.51 / 451% | 0 | 5–4 vs 0.027–0.278 (×0.01) | 0.59, 4.38 | scale_read |
| 1006145505 | BPB Instruments, 06-May-1997 | API-standard track=2 span=2 | no | 0.1 | -7 | 0.16 | 4.8 / 240.2% | 26.63 / 1331.7% | 0.997 | 5–3 vs 2–29.9 (×100) | 0.01, 3.4 | depth_labels_read, scale_read, curve_traced |
| 1051671013 | Eli Wireline Services, 12-Jul-2020 | API-standard track=2 span=2 | no | 0 | -27.5 | -0.81 | 11.01 / 137.6% | 20.78 / 259.8% | 1 | 2–10 vs 2.962–28.006 (×1) | -0.13, 8.03 | scale_read |
| 1053057681 | Eli Wireline Services, 16-Feb-2023 | API-standard track=2 span=2 | no | 0 | — | — | — | — | — | none vs —  | — | scale_read, single_curve_in_track |
| 1045114067 | Osage Wireline, 16-Dec-2015 | API-standard track=2 span=2 | no | 0 | -1 | 0.446 | 11.63 / 145.4% | 15.07 / 188.3% | 1 | 2–10 vs 4.852–25.272 (×1) | 0.04, 8.6 | scale_read, single_curve_in_track |
| 1044753901 | Gemini Wireline, 13-May-2014 | API-standard track=2 span=2 | no | 0 | 17 | -0.019 | 15.14 / 37.9% | 27.21 / 68% | 1 | 70–30 vs 6.349–30.086 (×1) | 0, 34.76 | scale_read, single_curve_in_track |
| 1044881843 | Weatherford, 18-Aug-2014 | own track identification | no | — | — | — | — | — | — | none vs —  | — | log_body_found |
| 1044226548 | Nabors Comp. and Prod. Serv., 06-Mar-2013 | API-standard track=2 span=2 | no | 0.02 | — | — | — | — | — | none vs —  | — | depth_labels_read, scale_read, curve_traced |
| 1043935932 | Superior Well Services, 21-Aug-2011 | API-standard track=2 span=2 | no | 0.01 | — | — | — | — | — | none vs —  | — | depth_labels_read, scale_read, curve_traced |
| 1044951959 | Gemini Wireline, 02-Jun-2015 | API-standard track=2 span=2 | no | 0 | -15.5 | 0.147 | 25.71 / 64.3% | 36.35 / 90.9% | 1 | 70–30 vs 3.987–30.466 (×1) | 0.14, 37.4 | scale_read, single_curve_in_track |

Refusals by failed check (a refusal can fail several): scale_read 12; single_curve_in_track 6; depth_labels_read 4; curve_traced 3; scan download failed (bare file name in the KGS index) 2; log_body_found 1.
Missing curves (not returned usable): 15 of 15; misidentified (usable but r < 0.5 or negative): 0.

**Arm B** (frozen hybrid a86ebd9, claude-opus-5-5, prompt f39d01b441ec): attempted 15, usable 0, usable meeting every criterion 0, usable but wrong curve 0. FAIL — P1 not met (0 usable of ≥5 required).

| KGS well | Logger, date | Track via | Usable | D1 tie RMS ft | D2 lag ft | C1 r | E1 median (units / % span) | E2 P90 (units / % span) | V1 coverage | Scale used vs LAS P5–P95 | Gain, offset | Visual metadata | Refusal / failed checks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1053392775 | Eli Wireline Services, 03-Sep-2023 | own track identification | no | 0 | — | — | — | — | — | none vs —  | — | refused "COMPENSATED NEUTRON"; refused by H5; cached | visual_H5_single_curve |
| 1053226300 | Halliburton, 16-Mar-2023 |  | no | — | — | — | — | — | — | none vs —  | — | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1044889893 | Gemini Wireline, 06-Oct-2014 |  | no | — | — | — | — | — | — | none vs —  | — | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1044261735 | Gemini Wireline, 26-Jul-2013 | own track identification | no | 0 | — | — | — | — | — | none vs —  | — | refused "NPOR"; refused by H4,H5; cached | visual_H4_curve_identity, visual_H5_single_curve |
| 1002953181 | Eli Wireline Services, 02-Dec-1998 | own track identification | no | 0.1 | — | — | — | — | — | none vs —  | — | refused "NEUTRON"; refused by H5; $0.087 | depth_labels_read, visual_H5_single_curve |
| 1044833269 | Weatherford, 27-May-2014 | own track identification | no | 0.02 | — | — | — | — | — | none vs —  | — | refused "Limestone Neutron Por."; refused by H1,H4,H5; $0.084 | visual_H1_track_on_rulings, visual_H4_curve_identity, visual_H5_single_curve |
| 1006145505 | BPB Instruments, 06-May-1997 | own track identification | no | 0.1 | — | — | — | — | — | none vs —  | — | refused; refused by H4; $0.104 | depth_labels_read, visual_H4_curve_identity |
| 1051671013 | Eli Wireline Services, 12-Jul-2020 | own track identification | no | 0 | — | — | — | — | — | none vs —  | — | refused "COMPENSATED NEUTRON"; refused by H1,H4,H5; $0.114 | visual_H1_track_on_rulings, visual_H4_curve_identity, visual_H5_single_curve |
| 1053057681 | Eli Wireline Services, 16-Feb-2023 | own track identification | no | 0 | — | — | — | — | — | none vs —  | — | refused "COMPENSATED NEUTRON"; refused by H2,H5; $0.124 | visual_H2_scale_numbers_ocr, visual_H5_single_curve |
| 1045114067 | Osage Wireline, 16-Dec-2015 | own track identification | no | 0 | — | — | — | — | — | none vs —  | — | refused "Neutron Porosity"; refused by H1,H4,H5; $0.115 | visual_H1_track_on_rulings, visual_H4_curve_identity, visual_H5_single_curve |
| 1044753901 | Gemini Wireline, 13-May-2014 | own track identification | no | 0 | — | — | — | — | — | none vs —  | — | refused "NPOR"; refused by H4,H5; $0.103 | visual_H4_curve_identity, visual_H5_single_curve |
| 1044881843 | Weatherford, 18-Aug-2014 | own track identification | no | — | — | — | — | — | — | none vs —  | — | not asked (no calibrated section) | log_body_found |
| 1044226548 | Nabors Comp. and Prod. Serv., 06-Mar-2013 | own track identification | no | 0.02 | — | — | — | — | — | none vs —  | — | refused "COMPENSATED NEUTRON"; refused by H5; $0.119 | depth_labels_read, visual_H5_single_curve |
| 1043935932 | Superior Well Services, 21-Aug-2011 | own track identification | no | 0.01 | — | — | — | — | — | none vs —  | — | refused "COMPENSATED NEUTRON"; refused by H4,H5; $0.103 | depth_labels_read, visual_H4_curve_identity, visual_H5_single_curve |
| 1044951959 | Gemini Wireline, 02-Jun-2015 | own track identification | no | 0 | — | — | — | — | — | none vs —  | — | refused "NPOR"; refused by H4,H5; $0.116 | visual_H4_curve_identity, visual_H5_single_curve |

Refusals by failed check (a refusal can fail several): visual_H5_single_curve 11; visual_H4_curve_identity 8; depth_labels_read 4; visual_H1_track_on_rulings 3; scan download failed (bare file name in the KGS index) 2; visual_H2_scale_numbers_ocr 1; log_body_found 1.
Missing curves (not returned usable): 15 of 15; misidentified (usable but r < 0.5 or negative): 0.

Visual metadata: the model was asked about (or a cached proposal reused for) 12 of 15 attempts; verified 0, refused 12. Proposals refused by rule (a proposal can fail several): H0 0, H1 3, H2 1, H3 0, H4 8, H5 11, H6 0, H7 0. Accepted scales consistent with the LAS P5–P95 (both inside the scale span): 0 of 0 with values.

#### sonic

**Arm A** (existing digitizer at 54b5aa8): attempted 15, usable 0, usable meeting every criterion 0, usable but wrong curve 0. FAIL — P1 not met (0 usable of ≥5 required).

| KGS well | Logger, date | Track via | Usable | D1 tie RMS ft | D2 lag ft | C1 r | E1 median (units / % span) | E2 P90 (units / % span) | V1 coverage | Scale used vs LAS P5–P95 | Gain, offset | Refusal / failed checks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1044262284 | Pioneer Energy Services, 17-Jun-2013 | own track identification | no | 0.03 | 0 | 0.01 | 86.61 / 866.1% | 113.91 / 1139.1% | 1 | 0–-10 vs 52.22–111.176 (×1) | 0, -8.05 | scale_read, single_curve_in_track |
| 1053412210 | Midwest Wireline, 04-Dec-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1053226300 | Halliburton, 16-Mar-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1033431725 | Log-Tech, 08-Sep-2005 | API-standard track=2 span=2 | no | 0.28 | — | — | — | — | — | none vs —  | — | scale_read |
| 1044889893 | Gemini Wireline, 06-Oct-2014 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1002953181 | Eli Wireline Services, 02-Dec-1998 | API-standard track=2 span=2 | no | 0.13 | — | — | — | — | — | none vs —  | — | scale_read |
| 1034870044 | Log-Tech, 10-Jun-2006 | own track identification | no | 0.2 | 0 | 0.904 | 62.54 / 156.3% | 74.22 / 185.5% | 0 | 30–-10 vs 51.624–84.55 (×1) | 0.32, -18.9 | scale_read |
| 1052039977 | Eli Wireline Services, 08-Sep-2021 | API-standard track=2 span=2 | no | 0 | 0 | 0.996 | 124.29 / 28.2% | 260.78 / 59.3% | 0.99 | 440–0 vs 53.082–138.081 (×1) | 4.22, -161.94 | scale_read |
| 1044753901 | Gemini Wireline, 13-May-2014 | API-standard track=2 span=2 | no | 0 | 0 | 0.987 | 79.22 / 198% | 91.43 / 228.6% | 1 | 30–-10 vs 56.853–113.295 (×1) | 0.39, -25.1 | scale_read |
| 1044226548 | Nabors Comp. and Prod. Serv., 06-Mar-2013 | API-standard track=2 span=2 | no | 0.02 | — | — | — | — | — | none vs —  | — | scale_read |
| 1044931522 | Gemini Wireline, 03-Dec-2014 | API-standard track=2 span=2 | no | 0 | 0 | 0.982 | 71.06 / 177.7% | 85.88 / 214.7% | 0.8 | 30–-10 vs 54.142–105.73 (×1) | 0.39, -25.15 | scale_read |
| 1044755375 | Pioneer Energy Services, 23-Jan-2014 | API-standard track=2 span=2 | no | 0.03 | 0 | 0.36 | 83.02 / 830.2% | 109.32 / 1093.2% | 1 | 0–-10 vs 55.004–110.825 (×1) | 0.04, -10.53 | scale_read, single_curve_in_track |
| 1044045232 | Superior Well Services, 16-Jan-2012 | API-standard track=2 span=2 | no | 0.03 | — | — | — | — | — | none vs —  | — | scale_read |
| 1044193112 | Pioneer Energy Services, 13-Dec-2012 | API-standard track=2 span=2 | no | 0.02 | 0 | 0.059 | 88.53 / 885.3% | 122.13 / 1221.3% | 1 | 0–-10 vs 54.316–119.612 (×1) | 0.01, -8.27 | scale_read, single_curve_in_track |
| 1053419921 | Eli Wireline Services, 12-Oct-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |

Refusals by failed check (a refusal can fail several): scale_read 11; scan download failed (bare file name in the KGS index) 4; single_curve_in_track 3.
Missing curves (not returned usable): 15 of 15; misidentified (usable but r < 0.5 or negative): 0.

**Arm B** (frozen hybrid a86ebd9, claude-opus-5-5, prompt f39d01b441ec): attempted 15, usable 0, usable meeting every criterion 0, usable but wrong curve 0. FAIL — P1 not met (0 usable of ≥5 required).

| KGS well | Logger, date | Track via | Usable | D1 tie RMS ft | D2 lag ft | C1 r | E1 median (units / % span) | E2 P90 (units / % span) | V1 coverage | Scale used vs LAS P5–P95 | Gain, offset | Visual metadata | Refusal / failed checks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1044262284 | Pioneer Energy Services, 17-Jun-2013 | own track identification | no | 0.03 | — | — | — | — | — | none vs —  | — | refused "Sonic Int"; refused by H1,H4; $0.108 | visual_H1_track_on_rulings, visual_H4_curve_identity |
| 1053412210 | Midwest Wireline, 04-Dec-2023 |  | no | — | — | — | — | — | — | none vs —  | — | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1053226300 | Halliburton, 16-Mar-2023 |  | no | — | — | — | — | — | — | none vs —  | — | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1033431725 | Log-Tech, 08-Sep-2005 | own track identification | no | 0.28 | — | — | — | — | — | none vs —  | — | refused; refused by H4; $0.096 | visual_H4_curve_identity |
| 1044889893 | Gemini Wireline, 06-Oct-2014 |  | no | — | — | — | — | — | — | none vs —  | — | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1002953181 | Eli Wireline Services, 02-Dec-1998 | own track identification | no | 0.13 | — | — | — | — | — | none vs —  | — | refused "SONIC"; refused by H5; cached | visual_H5_single_curve |
| 1034870044 | Log-Tech, 10-Jun-2006 | own track identification | no | 0.2 | — | — | — | — | — | none vs —  | — | refused; refused by H4; $0.092 | visual_H4_curve_identity |
| 1052039977 | Eli Wireline Services, 08-Sep-2021 | own track identification | no | 0 | — | — | — | — | — | none vs —  | — | refused; refused by H4; $0.109 | visual_H4_curve_identity |
| 1044753901 | Gemini Wireline, 13-May-2014 | own track identification | no | 0 | — | — | — | — | — | none vs —  | — | refused "DT"; refused by H5; $0.088 | visual_H5_single_curve |
| 1044226548 | Nabors Comp. and Prod. Serv., 06-Mar-2013 | own track identification | no | 0.02 | — | — | — | — | — | none vs —  | — | refused; refused by H4; $0.111 | visual_H4_curve_identity |
| 1044931522 | Gemini Wireline, 03-Dec-2014 | own track identification | no | 0 | — | — | — | — | — | none vs —  | — | refused "DT"; refused by H5; $0.092 | visual_H5_single_curve |
| 1044755375 | Pioneer Energy Services, 23-Jan-2014 | own track identification | no | 0.03 | — | — | — | — | — | none vs —  | — | refused "Sonic Int"; refused by H1,H2,H3,H4; $0.104 | visual_H1_track_on_rulings, visual_H2_scale_numbers_ocr, visual_H3_scale_kind, visual_H4_curve_identity |
| 1044045232 | Superior Well Services, 16-Jan-2012 | own track identification | no | 0.03 | — | — | — | — | — | none vs —  | — | refused; refused by H4; $0.115 | visual_H4_curve_identity |
| 1044193112 | Pioneer Energy Services, 13-Dec-2012 | own track identification | no | 0.02 | — | — | — | — | — | none vs —  | — | refused; refused by H4; $0.101 | visual_H4_curve_identity |
| 1053419921 | Eli Wireline Services, 12-Oct-2023 |  | no | — | — | — | — | — | — | none vs —  | — | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |

Refusals by failed check (a refusal can fail several): visual_H4_curve_identity 8; scan download failed (bare file name in the KGS index) 4; visual_H5_single_curve 3; visual_H1_track_on_rulings 2; visual_H2_scale_numbers_ocr 1; visual_H3_scale_kind 1.
Missing curves (not returned usable): 15 of 15; misidentified (usable but r < 0.5 or negative): 0.

Visual metadata: the model was asked about (or a cached proposal reused for) 11 of 15 attempts; verified 0, refused 11. Proposals refused by rule (a proposal can fail several): H0 0, H1 2, H2 1, H3 1, H4 8, H5 3, H6 0, H7 0. Accepted scales consistent with the LAS P5–P95 (both inside the scale span): 0 of 0 with values.

#### resistivity

**Arm A** (existing digitizer at 54b5aa8): attempted 15, usable 0, usable meeting every criterion 0, usable but wrong curve 0. FAIL — P1 not met (0 usable of ≥5 required).

| KGS well | Logger, date | Track via | Usable | D1 tie RMS ft | D2 lag ft | C1 r | E1 median (units / % span) | E2 P90 (units / % span) | V1 coverage | Scale used vs LAS P5–P95 | Gain, offset | Refusal / failed checks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1043948745 | Log-Tech, 04-Sep-2011 | API-standard track=2 span=2 | no | 0.03 | — | — | — | — | — | none vs —  | — | scale_read, single_curve_in_track |
| 1044262284 | Pioneer Energy Services, 17-Jun-2013 | own track identification | no | 0.02 | -17 | -0.037 | 1697.56 / 84.9% | 1761.67 / 88.1% | 0.999 | 0.2–2000 vs 4.583–56.686 (×1) | -0.01, 1402.4 | scale_read, single_curve_in_track |
| 1053412210 | Midwest Wireline, 04-Dec-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1053392775 | Eli Wireline Services, 03-Sep-2023 | API-standard track=2 span=2 | no | 0 | -30 | -0.083 | 42.87 / 39% | 56.89 / 51.7% | 0.989 | 1–111 vs 1.894–71.397 (×1) | 0, 54.71 | scale_read |
| 1053226300 | Halliburton, 16-Mar-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1033431725 | Log-Tech, 08-Sep-2005 | own track identification | no | 0.01 | 0 | 0.937 | 9.82 / 0.5% | 110.23 / 5.5% | 0.944 | 2–2000 vs 649.449–938.2 (×1) | 0.69, 261.64 | scale_read, single_curve_in_track |
| 1044889893 | Gemini Wireline, 06-Oct-2014 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1042905437 | Log-Tech, 27-Oct-2010 | own track identification | no | 0.03 | -5 | -0.03 | 898.08 / 45.1% | 1197.11 / 60.2% | 1 | 10.2–2000 vs 2.495–58.282 (×1) | 0, 939.63 | scale_read |
| 1044880964 | Pioneer Energy Services, 22-Sep-2014 | own track identification | no | 0.02 | -0.5 | 0.03 | 1562.61 / 78.1% | 1751.22 / 87.6% | 1 | 0.2–2000 vs 2.156–76.771 (×1) | 0.01, 1282.58 | scale_read, single_curve_in_track |
| 1042767737 | Log-Tech, 07-Sep-2010 | own track identification | no | 0.04 | -7 | 0.218 | 1675.94 / 83.8% | 1704.19 / 85.2% | 0.999 | 0.2–2000 vs 0.95–30.792 (×1) | 0, 1679.71 | scale_read, single_curve_in_track |
| 1044261735 | Gemini Wireline, 26-Jul-2013 | API-standard track=2 span=2 | no | 0.01 | -20.5 | -0.094 | 774.73 / 38.7% | 1060.43 / 53% | 1 | 0.2–2000 vs 2.189–25.994 (×1) | 0, 803.04 | scale_read |
| 1002953181 | Eli Wireline Services, 02-Dec-1998 | API-standard track=2 span=2 | no | 0.11 | — | — | — | — | — | none vs —  | — | depth_labels_read, scale_read |
| 1044254162 | Pioneer Energy Services, 20-Jun-2013 | own track identification | no | 0.02 | -18.5 | -0.011 | 1653.17 / 82.7% | 1684.27 / 84.2% | 0.999 | 0.2–2000 vs 2.645–54.826 (×1) | 0, 1472.57 | scale_read, single_curve_in_track |
| 1006145505 | BPB Instruments, 06-May-1997 | API-standard track=2 span=2 | no | 0.52 | 1.5 | -0.14 | 5.27 / 263.4% | 25.87 / 1293.3% | 0.507 | 2–0 vs 1.876–42.406 (×1) | 0, 1.56 | scale_read |
| 1039802375 | Superior Well Services, 11-May-2009 | own track identification | no | 0.02 | 0.5 | 0.736 | 832.38 / 41.6% | 1178.96 / 59% | 1 | 0.2–2000 vs 1.736–40.997 (×1) | 8.17, 764.56 | scale_read |

Refusals by failed check (a refusal can fail several): scale_read 12; single_curve_in_track 6; scan download failed (bare file name in the KGS index) 3; depth_labels_read 1.
Missing curves (not returned usable): 15 of 15; misidentified (usable but r < 0.5 or negative): 0.

**Arm B** (frozen hybrid a86ebd9, claude-opus-5-5, prompt f39d01b441ec): attempted 15, usable 0, usable meeting every criterion 0, usable but wrong curve 0. FAIL — P1 not met (0 usable of ≥5 required).

| KGS well | Logger, date | Track via | Usable | D1 tie RMS ft | D2 lag ft | C1 r | E1 median (units / % span) | E2 P90 (units / % span) | V1 coverage | Scale used vs LAS P5–P95 | Gain, offset | Visual metadata | Refusal / failed checks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1043948745 | Log-Tech, 04-Sep-2011 | own track identification | no | 0.03 | — | — | — | — | — | none vs —  | — | refused "Deep Resistivity"; refused by H1,H4,H5; cached | visual_H1_track_on_rulings, visual_H4_curve_identity, visual_H5_single_curve |
| 1044262284 | Pioneer Energy Services, 17-Jun-2013 | own track identification | no | 0.02 | — | — | — | — | — | none vs —  | — | refused "Deep Resistivity"; refused by H1,H4,H5; cached | visual_H1_track_on_rulings, visual_H4_curve_identity, visual_H5_single_curve |
| 1053412210 | Midwest Wireline, 04-Dec-2023 |  | no | — | — | — | — | — | — | none vs —  | — | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1053392775 | Eli Wireline Services, 03-Sep-2023 | own track identification | no | 0 | — | — | — | — | — | none vs —  | — | refused "DEEP INDUCTION"; refused by H1,H4,H5; $0.102 | visual_H1_track_on_rulings, visual_H4_curve_identity, visual_H5_single_curve |
| 1053226300 | Halliburton, 16-Mar-2023 |  | no | — | — | — | — | — | — | none vs —  | — | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1033431725 | Log-Tech, 08-Sep-2005 | own track identification | no | 0.01 | — | — | — | — | — | none vs —  | — | refused "Deep Resistivity"; refused by H1,H4,H5; cached | visual_H1_track_on_rulings, visual_H4_curve_identity, visual_H5_single_curve |
| 1044889893 | Gemini Wireline, 06-Oct-2014 |  | no | — | — | — | — | — | — | none vs —  | — | — | scan download failed: the KGS index gives a bare file name (no documented rule resolves it) |
| 1042905437 | Log-Tech, 27-Oct-2010 | own track identification | no | 0.03 | — | — | — | — | — | none vs —  | — | refused "Deep Resistivity"; refused by H1,H4,H5; cached | visual_H1_track_on_rulings, visual_H4_curve_identity, visual_H5_single_curve |
| 1044880964 | Pioneer Energy Services, 22-Sep-2014 | own track identification | no | 0.02 | — | — | — | — | — | none vs —  | — | refused "Deep Resistivity"; refused by H1,H4,H5; cached | visual_H1_track_on_rulings, visual_H4_curve_identity, visual_H5_single_curve |
| 1042767737 | Log-Tech, 07-Sep-2010 | own track identification | no | 0.04 | — | — | — | — | — | none vs —  | — | refused "Deep Resistivity"; refused by H1,H4,H5; cached | visual_H1_track_on_rulings, visual_H4_curve_identity, visual_H5_single_curve |
| 1044261735 | Gemini Wireline, 26-Jul-2013 | own track identification | no | 0.01 | — | — | — | — | — | none vs —  | — | refused "RILD"; refused by H1,H4,H5; $0.087 | visual_H1_track_on_rulings, visual_H4_curve_identity, visual_H5_single_curve |
| 1002953181 | Eli Wireline Services, 02-Dec-1998 | own track identification | no | 0.11 | — | — | — | — | — | none vs —  | — | refused "ILD"; refused by H1,H4,H5; $0.097 | depth_labels_read, visual_H1_track_on_rulings, visual_H4_curve_identity, visual_H5_single_curve |
| 1044254162 | Pioneer Energy Services, 20-Jun-2013 | own track identification | no | 0.02 | — | — | — | — | — | none vs —  | — | refused "Deep Resistivity"; refused by H1,H4,H5; cached | visual_H1_track_on_rulings, visual_H4_curve_identity, visual_H5_single_curve |
| 1006145505 | BPB Instruments, 06-May-1997 | own track identification | no | 0.52 | — | — | — | — | — | none vs —  | — | refused; refused by H4; cached | visual_H4_curve_identity |
| 1039802375 | Superior Well Services, 11-May-2009 | own track identification | no | 0.02 | — | — | — | — | — | none vs —  | — | refused "DEEP INDUCTION"; refused by H1,H4,H5; $0.095 | visual_H1_track_on_rulings, visual_H4_curve_identity, visual_H5_single_curve |

Refusals by failed check (a refusal can fail several): visual_H4_curve_identity 12; visual_H1_track_on_rulings 11; visual_H5_single_curve 11; scan download failed (bare file name in the KGS index) 3; depth_labels_read 1.
Missing curves (not returned usable): 15 of 15; misidentified (usable but r < 0.5 or negative): 0.

Visual metadata: the model was asked about (or a cached proposal reused for) 12 of 15 attempts; verified 0, refused 12. Proposals refused by rule (a proposal can fail several): H0 0, H1 11, H2 0, H3 0, H4 12, H5 11, H6 0, H7 0. Accepted scales consistent with the LAS P5–P95 (both inside the scale span): 0 of 0 with values.


