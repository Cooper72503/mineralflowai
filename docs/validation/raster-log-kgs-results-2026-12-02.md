# Scanned-log digitizer: counted validation run against KGS (2026-12-02)

Criteria, well-selection rule and comparison method: `raster-log-acceptance-criteria-2026-12-02.md`, committed (7ab199a)
before this run and not changed. Every attempted well is listed below, including refusals, download failures and crashes.

**Result: no curve family passes. `RASTER_VALIDATION.passed` stays empty, so every digitized curve stays `usable: false`
and the petrophysics tools do not accept it.**

## What was run

- Source: Kansas Geological Survey public indexes (`ks_elog_scans.txt` × `ks_las_files.txt`, joined on KID), files from
  `kgsimages.blob.core.windows.net`. 75 family attempts on 35 distinct wells (a well can count for several families),
  plus wells skipped as ineligible before running (listed per family). Downloads: 224 MB in total, all public KGS files,
  kept outside git (`~/Mineral-ai-worktrees/raster-validation/kgs/val`). No TRRC, Neubus or other CAPTCHA site was used.
- Every scan was a TIFF and went through the new streaming decoder and `digitizeScanBytes` → `digitizeTiff`, the
  production entry point. Of the 60 scans that were fetched and decoded: 41 bilevel CCITT Group 4, 4 bilevel LZW, 1 bilevel
  uncompressed, 5 8-bit gray LZW, and 9 RGB LZW. No decoding failures. (15 attempts produced no image: 13 index URL
  problems and 2 OCR crashes; see Findings.)
- Per well: the digitizer's own track identification (`track: 0`); when it named no track, the API-standard track
  declared in the criteria. Scale read on the log only (no scale supplied). Digitizer as committed in 0b1950f (`ws/tiff`; unchanged through 9c9b2d0).
- Harness: `raster-validation/scripts/select.mjs` (selection), `validate-run.mjs` (eligibility, runs, stop rule),
  `validate2.mts` (metrics), `summarize.mjs` (these tables). Raw per-well JSON in `raster-validation/results2/`.

Column notes: D1 = RMS residual of the depth calibration over its tie points; D2 = lag of best correlation with the LAS
(±30 ft); C1 = Pearson r at zero lag (log10 for log scales); E1/E2 = median / 90th-percentile absolute error in curve units
(log10 decades for log scales) and as a share of the scale span; V1 = coverage. "Scale read vs LAS P5–P95" and "Gain,
offset" (least squares, digitized = gain·LAS + offset; 1, 0 is perfect) are diagnostics that do not count. A "usable"
curve passed every blocking check except the validation gate itself; only usable curves count toward a pass.

## Verdict per family

| Family | Attempted | Usable | Usable meeting D1–V1 | Usable but wrong curve | Verdict |
|---|---|---|---|---|---|
| gamma_ray | 15 | 1 | 0 | 0 | FAIL — P1 (1 usable) and P2 (1 usable curve(s) miss the accuracy criteria) |
| sp | 15 | 1 | 0 | 1 | FAIL — P1 (1 usable) and P2 (1 usable curve(s) miss the accuracy criteria) |
| neutron | 15 | 0 | 0 | 0 | FAIL — P1 not met (0 usable of ≥5 required) |
| sonic | 15 | 0 | 0 | 0 | FAIL — P1 not met (0 usable of ≥5 required) |
| resistivity | 15 | 5 | 0 | 5 | FAIL — P2 (5 usable curve(s) miss the accuracy criteria) |

"Usable but wrong curve" = usable with r < 0.5 or negative. All five resistivity cases are the same identification error
(see Findings); the validation gate kept them out of every downstream tool.

## Per-family detail

### gamma ray

Attempted 15 wells (hash order); usable (all blocking checks but the validation gate) 1; skipped as ineligible before running 8.

| KGS well | Logger, date | Track via | Usable | D1 tie RMS ft | D2 lag ft | C1 r | E1 median (units / % span) | E2 P90 (units / % span) | V1 coverage | Scale read vs LAS P5–P95 | Gain, offset | Refusal / failed checks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1044861914 | Schlumberger, 09-Jul-2014 | API-standard track=1 | no | 0 | 0 | — | — / —% | — / —% | 0 | 81–-5298 vs — (×100) | —, — | scale_read, single_curve_in_track |
| 1043948745 | Log-Tech, 04-Sep-2011 | API-standard track=1 | no | 0.03 | 0 | 0.821 | 145.62 / 72.8% | 152.28 / 76.1% | 1 | -160–40 vs 21.134–108.572 (×1) | 0.9, -139.13 | scale_box_names_curve |
| 1044262284 | Pioneer Energy Services, 17-Jun-2013 | API-standard track=1 | no | 0.02 | 0 | 0.768 | 136.05 / 68% | 150.58 / 75.3% | 0.879 | -160–40 vs 27.667–135.75 (×1) | 0.78, -121.06 | scale_box_names_curve |
| 1053412210 | Midwest Wireline, 04-Dec-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: HEAD  TypeError: Failed to parse URL from 711382.tif |
| 1053392775 | Eli Wireline Services, 03-Sep-2023 | own track identification | no | 0 | 0 | 0.524 | 0.34 / 0.2% | 1.76 / 1.2% | 0.983 | 0–150 vs 23.448–120.228 (×1) | 0.38, 33.52 | scale_read |
| 1053226300 | Halliburton, 16-Mar-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: HEAD  TypeError: Failed to parse URL from 678747.tif |
| 1033431725 | Log-Tech, 08-Sep-2005 | own track identification | **yes** | 0.01 | -0.5 | 0.534 | 9.51 / 6.3% | 53.95 / 36% | 0.928 | 0–150 vs 44.66–136.068 (×1) | 0.39, 64.36 | **fails C1,E1,E2** |
| 1042905437 | Log-Tech, 27-Oct-2010 | API-standard track=1 | no | 0.03 | 0.5 | 0.656 | 144.58 / 72.3% | 161.19 / 80.6% | 1 | -160–40 vs 19.694–118.232 (×1) | 0.61, -124.42 | scale_box_names_curve |
| 1044880964 | Pioneer Energy Services, 22-Sep-2014 | API-standard track=1 | no | 0.02 | 0 | 0.843 | 145.51 / 72.8% | 152.61 / 76.3% | 1 | -160–40 vs 19.72–111.105 (×1) | 0.92, -139.52 | scale_box_names_curve |
| 1042767737 | Log-Tech, 07-Sep-2010 | API-standard track=1 | no | 0.04 | 3.5 | 0.618 | 150.54 / 75.3% | 154.48 / 77.2% | 0.292 | -160–40 vs 16.868–151.909 (×1) | 0.67, -122.28 | scale_box_names_curve, off_scale_and_wrap |
| 1044261735 | Gemini Wireline, 26-Jul-2013 | API-standard track=1 | no | 0 | 0 | 0.646 | 43.74 / 437.4% | 78.01 / 780.1% | 0 | 6–16 vs 25.127–110.176 (×1) | 0.03, 8 | scale_read |
| 1002953181 | Eli Wireline Services, 02-Dec-1998 | API-standard track=1 | no | 0.13 | — | — | — | — | — | none vs —  | — | scale_read |
| 1038452251 | Log-Tech, 05-Dec-2008 | API-standard track=1 | no | 0.03 | — | — | — | — | — | none vs —  | — | scale_read |
| 1044254162 | Pioneer Energy Services, 20-Jun-2013 | API-standard track=1 | no | 0.02 | 0 | 0.796 | 143.22 / 71.6% | 151.26 / 75.6% | 1 | -160–40 vs 23.21–117.188 (×1) | 0.79, -129.65 | scale_box_names_curve |
| 1006145505 | BPB Instruments, 06-May-1997 | API-standard track=1 | no | 0.52 | — | — | — | — | — | none vs —  | — | scale_read, off_scale_and_wrap |

Summary, usable curves (n=1): D1 median 0.01 ft / max 0.01 ft; |D2| median 0.5 / max 0.5 ft; C1 median 0.534; E1 median 6.3% of span; E2 median 36%; V1 median 0.928. Usable but wrong curve (r < 0.5 or negative): 0. Usable curves meeting every criterion: 0 of 1.
All attempted curves with values (diagnostic, n=10): D1 median 0.02 ft; C1 median 0.656.
Refusals by failed check (a refusal can fail several): scale_read 6; scale_box_names_curve 6; off_scale_and_wrap 2; single_curve_in_track 1; scan download failed: HEAD  TypeError: Failed to parse URL from 711382.tif 1; scan download failed: HEAD  TypeError: Failed to parse URL from 678747.tif 1.
Ineligible (skipped before running): LAS date not within 2 days of the scan: 3; LAS lacks the family's curve: 3; LAS from a digitizing vendor/process: 1; LAS download failed or too large: 1.

**Verdict: FAIL — P1 (1 usable) and P2 (1 usable curve(s) miss the accuracy criteria).**

### sp

Attempted 15 wells (hash order); usable (all blocking checks but the validation gate) 1; skipped as ineligible before running 8.

| KGS well | Logger, date | Track via | Usable | D1 tie RMS ft | D2 lag ft | C1 r | E1 median (units / % span) | E2 P90 (units / % span) | V1 coverage | Scale read vs LAS P5–P95 | Gain, offset | Refusal / failed checks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1043948745 | Log-Tech, 04-Sep-2011 | API-standard track=1 | no | 0.03 | 0 | 0.416 | 45.33 / 22.7% | 72.5 / 36.2% | 0.998 | -160–40 vs -83.471–-30.285 (×1) | 0.84, -43.88 | scale_box_names_curve |
| 1044262284 | Pioneer Energy Services, 17-Jun-2013 | API-standard track=1 | no | 0.02 | 0 | 0.52 | 36.05 / 18% | 64.14 / 32.1% | 0.909 | -160–40 vs -114.537–-30.799 (×1) | 1, 10.5 | scale_box_names_curve |
| 1053412210 | Midwest Wireline, 04-Dec-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: HEAD  TypeError: Failed to parse URL from 711382.tif |
| 1053392775 | Eli Wireline Services, 03-Sep-2023 | API-standard track=1 | no | 0 | -0.5 | 0.346 | 148.96 / 49.7% | 219.78 / 73.3% | 0.998 | -250–50 vs -26.959–56.186 (×1) | 0.79, -139.86 | scale_box_names_curve, scale_read |
| 1044889893 | Gemini Wireline, 06-Oct-2014 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: HEAD  TypeError: Failed to parse URL from 699598.tif |
| 1042905437 | Log-Tech, 27-Oct-2010 | API-standard track=1 | no | 0.03 | 28 | 0.085 | 31.4 / 15.7% | 84.83 / 42.4% | 1 | -160–40 vs -175.242–-40.334 (×1) | 0.08, -78.7 | scale_box_names_curve |
| 1044880964 | Pioneer Energy Services, 22-Sep-2014 | API-standard track=1 | no | 0.02 | 1.5 | 0.41 | 37.9 / 19% | 65.83 / 32.9% | 0.999 | -160–40 vs -91.524–-45.144 (×1) | 1.08, -21.9 | scale_box_names_curve |
| 1042767737 | Log-Tech, 07-Sep-2010 | API-standard track=1 | no | 0.04 | 3.5 | 0.659 | 229.13 / 114.6% | 291.64 / 145.8% | 0 | -160–40 vs -337.045–-242.43 (×1) | 1.25, 304.08 | scale_box_names_curve, off_scale_and_wrap |
| 1044261735 | Gemini Wireline, 26-Jul-2013 | own track identification | **yes** | 0.01 | 0 | 0.325 | 109.58 / 54.8% | 138.93 / 69.5% | 0.992 | -100–100 vs 56.803–99.43 (×1) | 0.9, -94.65 | **fails C1,E1,E2** |
| 1038452251 | Log-Tech, 07-Dec-2008 | API-standard track=1 | no | 0.03 | — | — | — | — | — | none vs —  | — | scale_read |
| 1044254162 | Pioneer Energy Services, 20-Jun-2013 | API-standard track=1 | no | 0.02 | 0 | 0.18 | 28.93 / 14.5% | 73.75 / 36.9% | 0.999 | -160–40 vs -129.027–-46.23 (×1) | 0.25, -58.22 | scale_box_names_curve |
| 1044564365 | Cornish, 28-Jun-2013 | API-standard track=1 | no | 0 | — | — | — | — | — | none vs —  | — | scale_read |
| 1039802375 | Superior Well Services, 11-May-2009 | API-standard track=1 | no | 0.02 | -24.5 | -0.396 | 140.86 / 70.4% | 197.83 / 98.9% | 1 | 250–50 vs -5.843–73.49 (×1) | -0.63, 191.1 | scale_read |
| 1031315849 | Cornish, 03-Jun-2004 | own track identification | no | — | — | — | — | — | — | none vs —  | — | log_body_found |
| 1051671013 | Eli Wireline Services, 12-Jul-2020 | API-standard track=1 | no | 0 | 0.5 | 0.598 | 18.49 / 12.3% | 54.25 / 36.2% | 0.981 | 0–150 vs -6.401–54.282 (×1) | 0.83, 26.36 | scale_box_names_curve |

Summary, usable curves (n=1): D1 median 0.01 ft / max 0.01 ft; |D2| median 0 / max 0 ft; C1 median 0.325; E1 median 54.8% of span; E2 median 69.5%; V1 median 0.992. Usable but wrong curve (r < 0.5 or negative): 1. Usable curves meeting every criterion: 0 of 1.
All attempted curves with values (diagnostic, n=10): D1 median 0.02 ft; C1 median 0.346.
Refusals by failed check (a refusal can fail several): scale_box_names_curve 8; scale_read 4; scan download failed: HEAD  TypeError: Failed to parse URL from 711382.tif 1; scan download failed: HEAD  TypeError: Failed to parse URL from 699598.tif 1; off_scale_and_wrap 1; log_body_found 1.
Ineligible (skipped before running): LAS lacks the family's curve: 6; LAS from a digitizing vendor/process: 1; LAS download failed or too large: 1.

**Verdict: FAIL — P1 (1 usable) and P2 (1 usable curve(s) miss the accuracy criteria).**

### neutron

Attempted 15 wells (hash order); usable (all blocking checks but the validation gate) 0; skipped as ineligible before running 15.

| KGS well | Logger, date | Track via | Usable | D1 tie RMS ft | D2 lag ft | C1 r | E1 median (units / % span) | E2 P90 (units / % span) | V1 coverage | Scale read vs LAS P5–P95 | Gain, offset | Refusal / failed checks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1053392775 | Eli Wireline Services, 03-Sep-2023 | API-standard track=2 span=2 | no | 0 | 0.5 | 0.2 | 5.76 / 28.8% | 12.98 / 64.9% | 0.983 | 30–10 vs 2.18–25.948 (×1) | 0.06, 16.04 | scale_read, single_curve_in_track |
| 1053226300 | Halliburton, 16-Mar-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: HEAD  TypeError: Failed to parse URL from 678749.tif |
| 1044889893 | Gemini Wireline, 06-Oct-2014 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: HEAD  TypeError: Failed to parse URL from 699593.tif |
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

Summary, usable curves (n=0): D1 median — ft / max — ft; |D2| median — / max — ft; C1 median —; E1 median —% of span; E2 median —%; V1 median —. Usable but wrong curve (r < 0.5 or negative): 0. Usable curves meeting every criterion: 0 of 0.
All attempted curves with values (diagnostic, n=8): D1 median 0 ft; C1 median 0.147.
Refusals by failed check (a refusal can fail several): scale_read 12; single_curve_in_track 6; depth_labels_read 4; curve_traced 3; scan download failed: HEAD  TypeError: Failed to parse URL from 678749.tif 1; scan download failed: HEAD  TypeError: Failed to parse URL from 699593.tif 1; log_body_found 1.
Ineligible (skipped before running): LAS lacks the family's curve: 11; LAS date not within 2 days of the scan: 3; LAS download failed or too large: 1.

**Verdict: FAIL — P1 not met (0 usable of ≥5 required).**

### sonic

Attempted 15 wells (hash order); usable (all blocking checks but the validation gate) 0; skipped as ineligible before running 6.

| KGS well | Logger, date | Track via | Usable | D1 tie RMS ft | D2 lag ft | C1 r | E1 median (units / % span) | E2 P90 (units / % span) | V1 coverage | Scale read vs LAS P5–P95 | Gain, offset | Refusal / failed checks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1044262284 | Pioneer Energy Services, 17-Jun-2013 | own track identification | no | 0.03 | 0 | 0.01 | 86.61 / 866.1% | 113.91 / 1139.1% | 1 | 0–-10 vs 52.22–111.176 (×1) | 0, -8.05 | scale_read, single_curve_in_track |
| 1053412210 | Midwest Wireline, 04-Dec-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: HEAD  TypeError: Failed to parse URL from 711393.tif |
| 1053226300 | Halliburton, 16-Mar-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: HEAD  TypeError: Failed to parse URL from 678747.tif |
| 1033431725 | Log-Tech, 08-Sep-2005 | API-standard track=2 span=2 | no | — | — | — | — | — | — | none vs —  | — | digitizer crashed or timed out |
| 1044889893 | Gemini Wireline, 06-Oct-2014 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: HEAD  TypeError: Failed to parse URL from 699594.tif |
| 1002953181 | Eli Wireline Services, 02-Dec-1998 | API-standard track=2 span=2 | no | 0.13 | — | — | — | — | — | none vs —  | — | scale_read |
| 1034870044 | Log-Tech, 10-Jun-2006 | own track identification | no | 0.2 | 0 | 0.904 | 62.54 / 156.3% | 74.22 / 185.5% | 0 | 30–-10 vs 51.624–84.55 (×1) | 0.32, -18.9 | scale_read |
| 1052039977 | Eli Wireline Services, 08-Sep-2021 | API-standard track=2 span=2 | no | 0 | 0 | 0.996 | 124.29 / 28.2% | 260.78 / 59.3% | 0.99 | 440–0 vs 53.082–138.081 (×1) | 4.22, -161.94 | scale_read |
| 1044753901 | Gemini Wireline, 13-May-2014 | API-standard track=2 span=2 | no | 0 | 0 | 0.987 | 79.22 / 198% | 91.43 / 228.6% | 1 | 30–-10 vs 56.853–113.295 (×1) | 0.39, -25.1 | scale_read |
| 1044226548 | Nabors Comp. and Prod. Serv., 06-Mar-2013 | API-standard track=2 span=2 | no | 0.02 | — | — | — | — | — | none vs —  | — | scale_read |
| 1044931522 | Gemini Wireline, 03-Dec-2014 | API-standard track=2 span=2 | no | 0 | 0 | 0.982 | 71.06 / 177.7% | 85.88 / 214.7% | 0.8 | 30–-10 vs 54.142–105.73 (×1) | 0.39, -25.15 | scale_read |
| 1044755375 | Pioneer Energy Services, 23-Jan-2014 | API-standard track=2 span=2 | no | 0.03 | 0 | 0.36 | 83.02 / 830.2% | 109.32 / 1093.2% | 1 | 0–-10 vs 55.004–110.825 (×1) | 0.04, -10.53 | scale_read, single_curve_in_track |
| 1044045232 | Superior Well Services, 16-Jan-2012 | API-standard track=2 span=2 | no | — | — | — | — | — | — | none vs —  | — | digitizer crashed or timed out |
| 1044193112 | Pioneer Energy Services, 13-Dec-2012 | API-standard track=2 span=2 | no | 0.02 | 0 | 0.059 | 88.53 / 885.3% | 122.13 / 1221.3% | 1 | 0–-10 vs 54.316–119.612 (×1) | 0.01, -8.27 | scale_read, single_curve_in_track |
| 1053419921 | Eli Wireline Services, 12-Oct-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: HEAD  TypeError: Failed to parse URL from 719093.tif |

Summary, usable curves (n=0): D1 median — ft / max — ft; |D2| median — / max — ft; C1 median —; E1 median —% of span; E2 median —%; V1 median —. Usable but wrong curve (r < 0.5 or negative): 0. Usable curves meeting every criterion: 0 of 0.
All attempted curves with values (diagnostic, n=7): D1 median 0.02 ft; C1 median 0.904.
Refusals by failed check (a refusal can fail several): scale_read 9; single_curve_in_track 3; digitizer crashed or timed out 2; scan download failed: HEAD  TypeError: Failed to parse URL from 711393.tif 1; scan download failed: HEAD  TypeError: Failed to parse URL from 678747.tif 1; scan download failed: HEAD  TypeError: Failed to parse URL from 699594.tif 1; scan download failed: HEAD  TypeError: Failed to parse URL from 719093.tif 1.
Ineligible (skipped before running): LAS lacks the family's curve: 6.

**Verdict: FAIL — P1 not met (0 usable of ≥5 required).**

### resistivity

Attempted 15 wells (hash order); usable (all blocking checks but the validation gate) 5; skipped as ineligible before running 6.

| KGS well | Logger, date | Track via | Usable | D1 tie RMS ft | D2 lag ft | C1 r | E1 median (units / % span) | E2 P90 (units / % span) | V1 coverage | Scale read vs LAS P5–P95 | Gain, offset | Refusal / failed checks |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1043948745 | Log-Tech, 04-Sep-2011 | own track identification | **yes** | 0.03 | 16 | 0.071 | 112.1 / 56% | 175.17 / 87.6% | 1 | -160–40 vs 3.18–79.28 (×1) | 0, -88.9 | **fails D2,C1,E1,E2** |
| 1044262284 | Pioneer Energy Services, 17-Jun-2013 | own track identification | **yes** | 0.02 | -30 | -0.545 | 60.55 / 30.3% | 152.28 / 76.1% | 0.93 | -160–40 vs 4.561–53.965 (×1) | -1.49, -31.91 | **fails D2,C1,E1,E2** |
| 1053412210 | Midwest Wireline, 04-Dec-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: HEAD  TypeError: Failed to parse URL from 711382.tif |
| 1053392775 | Eli Wireline Services, 03-Sep-2023 | own track identification | no | 0 | -10 | -0.256 | 143.54 / 47.8% | 215.39 / 71.8% | 0.997 | -250–50 vs 1.894–63.471 (×1) | -0.64, -113.48 | scale_read |
| 1053226300 | Halliburton, 16-Mar-2023 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: HEAD  TypeError: Failed to parse URL from 678746.tif |
| 1033431725 | Log-Tech, 08-Sep-2005 | own track identification | no | 0.01 | 0 | 0.937 | 9.82 / 0.5% | 110.23 / 5.5% | 0.944 | 2–2000 vs 649.449–938.2 (×1) | 0.69, 261.64 | scale_read, single_curve_in_track |
| 1044889893 | Gemini Wireline, 06-Oct-2014 |  | no | — | — | — | — | — | — | none vs —  | — | scan download failed: HEAD  TypeError: Failed to parse URL from 699598.tif |
| 1042905437 | Log-Tech, 27-Oct-2010 | own track identification | **yes** | 0.03 | 9.5 | -0.021 | 105.43 / 52.7% | 153.22 / 76.6% | 1 | -160–40 vs 2.495–55.19 (×1) | 0, -85.08 | **fails D2,C1,E1,E2** |
| 1044880964 | Pioneer Energy Services, 22-Sep-2014 | own track identification | **yes** | 0.02 | 8.5 | 0.055 | 110.82 / 55.4% | 156.34 / 78.2% | 0.999 | -160–40 vs 2.156–78.327 (×1) | 0, -88.75 | **fails D2,C1,E1,E2** |
| 1042767737 | Log-Tech, 07-Sep-2010 | own track identification | no | 0.04 | 2.5 | 0.167 | 59.85 / 29.9% | 148.26 / 74.1% | 0.149 | -160–40 vs 3.429–16.486 (×1) | 0, -65.69 | off_scale_and_wrap |
| 1044261735 | Gemini Wireline, 26-Jul-2013 | own track identification | no | 0.01 | -20.5 | -0.094 | 774.73 / 38.7% | 1060.43 / 53% | 1 | 0.2–2000 vs 2.189–25.994 (×1) | 0, 803.04 | scale_read |
| 1002953181 | Eli Wireline Services, 02-Dec-1998 | API-standard track=2 span=2 | no | 0.11 | — | — | — | — | — | none vs —  | — | depth_labels_read, scale_read |
| 1044254162 | Pioneer Energy Services, 20-Jun-2013 | own track identification | **yes** | 0.02 | 15 | 0.072 | 101.44 / 50.7% | 153.74 / 76.9% | 1 | -160–40 vs 2.645–57.115 (×1) | 0, -78.59 | **fails D2,C1,E1,E2** |
| 1006145505 | BPB Instruments, 06-May-1997 | API-standard track=2 span=2 | no | 0.52 | 1.5 | -0.14 | 5.27 / 263.4% | 25.87 / 1293.3% | 0.507 | 2–0 vs 1.876–42.406 (×1) | 0, 1.56 | scale_read |
| 1039802375 | Superior Well Services, 11-May-2009 | own track identification | no | 0.02 | 0.5 | 0.736 | 832.38 / 41.6% | 1178.96 / 59% | 1 | 0.2–2000 vs 1.736–40.997 (×1) | 8.17, 764.56 | scale_read |

Summary, usable curves (n=5): D1 median 0.02 ft / max 0.03 ft; |D2| median 15 / max 30 ft; C1 median 0.055; E1 median 52.7% of span; E2 median 76.9%; V1 median 1. Usable but wrong curve (r < 0.5 or negative): 5. Usable curves meeting every criterion: 0 of 5.
All attempted curves with values (diagnostic, n=11): D1 median 0.02 ft; C1 median 0.055.
Refusals by failed check (a refusal can fail several): scale_read 6; scan download failed: HEAD  TypeError: Failed to parse URL from 711382.tif 1; scan download failed: HEAD  TypeError: Failed to parse URL from 678746.tif 1; single_curve_in_track 1; scan download failed: HEAD  TypeError: Failed to parse URL from 699598.tif 1; off_scale_and_wrap 1; depth_labels_read 1.
Ineligible (skipped before running): LAS lacks the family's curve: 4; LAS from a digitizing vendor/process: 1; LAS download failed or too large: 1.

**Verdict: FAIL — P2 (5 usable curve(s) miss the accuracy criteria).**


## Findings

1. **Depth calibration works.** On the 58 attempts with a depth fit, D1 had a median of 0.025 ft and a maximum of 0.52 ft,
   from a median of 17 tie points (depth numbers read by OCR, snapped to the heavy grid line beside each). Wherever the
   traced curve really matched the LAS (best-lag r ≥ 0.8, 7 curves), the best lag was 0.0 ft every time. Depth is not why
   families fail.
2. **The scale is the main reason for refusal.** `scale_read` failed in 37 of 75 attempts. Modern multi-curve logs print
   several scales in one box (GR 0–150 with an SP −160…40 or RXO/RT line in track 1; neutron, density and sonic scales
   over tracks 2–3). The reader then picks a pair that belongs to another curve, or sees that the box is ambiguous, and
   refuses. That is the correct, safe outcome, but it leaves few usable curves. Some logs print no numeric scale at all.
   When the shape was right but the scale was wrong, the gain and offset columns show it: sonic r is 0.90–0.996, but
   E1 is 28–198% of the span because the porosity scale (30…−10) or a 440…0 scale was read for DT.
3. **Multi-curve tracks.** `single_curve_in_track` failed in 11 attempts, mostly density-neutron and array logs.
   Separating crossing curves (by line style) is not implemented, so these are refused.
4. **False identification (fixed after the run, not counted).** Above track 1 of Dual Induction logs, the box line
   "-160 RXO/RT 40" was taken as naming a resistivity curve, because "RT" matched. That gave 5 usable resistivity curves
   that were really the RXO/RT ratio (r ≈ 0, E1 ≈ 50% of span). The same line made every gamma-ray and SP request on
   those logs refuse with `scale_box_names_curve`, which was correct. The validation gate kept all five out of
   interpretation. After the run, names are matched only as whole words and a ratio names no curve. A non-counting
   re-run of the five refuses all of them.
5. **Crash on long logs (fixed after the run, not counted).** Two sonic scans were 67,900 rows tall. Their depth numbers,
   stacked into one OCR sheet, went over tesseract's 32,767 px limit, and the OCR worker killed the process. Sheets now
   stay under 30,000 px, and a non-counting re-run of both completes (both are then refused: no track names DT). TRRC logs
   are this long, so this mattered.
6. **Index problems counted against us, as pre-registered.** For 13 attempts the KGS index gives a relative scan URL
   (e.g. `711382.tif`), so the scan could not be fetched. Per the criteria, these count as attempts ("downloads that
   fail").
7. **Accuracy where a single curve was traced with its own scale.** Gamma ray on 1033431725 (usable) has the right
   depth (lag −0.5 ft) and coverage 0.93, but r is 0.53 and gain 0.39: the track holds more than the curve the reader
   scaled. On SP 1044261735 (usable), the box read −100…100 while the LAS runs 57–99 mV (r 0.33): an SP baseline shift
   or a different curve. Neither meets the criteria, and the family verdicts reflect that.

## Development well (not counted): why KGS 1025773488 gave GR r = 0.579

- **Track edge.** A thin margin line 29 px outside the heavy track border was taken as the left edge of track 1. The
  border then lay inside the track, and wherever the gamma ray went off scale the tracer followed the border. That
  produced 13% competing rows and the 650–800 ft failure (traced at "9 API" while the LAS read about 100).
- **Scale.** The box border next to the scale's "0" was read as "1"/"10". Fixed (0b1950f): margin lines are dropped,
  rulings are removed before scale OCR, and each end number is confirmed by a tight re-read. The scale is now read
  correctly (0–150, confirmed) and r rises to 0.80, with E1 1.4% and E2 7.8% of span.
- **The rest is the truth data.** The print is "pass2". At, for example, 338 ft the printed curve sits at 78 API while
  the LAS reads 57. The print and the LAS agree exactly below 850 ft (r 0.99–1.00, MAE about 1 API) but not between
  250 and 800 ft, so the LAS appears to be a different pass over that interval.

## Texas set that would follow

The TRRC catalog (production table `trrc_well_logs`) lists 29,674 same-run TIFF+LAS pairs (same API and log date) on
24,587 Texas wells. 18 are in Gaines County San Andres fields: for example, the Seminole Draw neutron runs on
42-165-38727 (2022-06-20), 38516 (2020-06-01), 38353 (2019-09-24) and 38352 (2018-12-17), and the Seminole San Andres
gamma ray on 42-165-38632 (2018-03-07). None are ODC wells. TRRC serves these files only through Neubus (CAPTCHA,
manual) or Energy-Depot, so none were fetched. With the same pre-registered criteria, they would be the next validation
set, once retrieved by hand into the log library.
