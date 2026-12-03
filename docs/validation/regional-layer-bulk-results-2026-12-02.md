# Regional layers against later-filed W-2 tops: results (run of 3 December 2026)

Protocol: `docs/validation/regional-layer-bulk-protocol-2026-12-02.md`, committed in c3ab296 (3 Dec 2026 01:17 CST)
before the script (d903b5f, 01:18 CST) and before any result. The run was scored at 2026-12-03T17:52:45Z, once.
Nothing in the protocol or the script was changed after the run. No defect has been fixed since; if one is, it
will be described here and the run will not be re-scored.

Machine-readable numbers: `docs/validation/regional-layer-bulk-results-2026-12-02.json` (aggregates and the
listed outliers only).

## What was run

- **Store** (read-only): MineralFlow's TRRC bulk store, built 2026-12-01T09:25Z.
  - W-2/G-1 completion packets, approvals and submissions 2020-08-31 → 2026-11-29.
  - Full Wellbore (dbf900), statewide, retrieved 2026-11-30; latest filing date in the file 2026-11-24.
  - TRRC county well layers, 2026-12-01.
- **Scope**: 62 counties read: every county whose extent meets the combined bounding box of the 15 layers,
  widened by 0.2°. No request was sent to TRRC's public query apps.
- **Layers**: all 15 EIA structure layers in `LAYER_SOURCES`, each scored against tops filed after its own
  publication date.
- **Locations** of set A picks, counted per (layer, well) after the elevation check and before the map lookup:
  TRRC well layer 121,518; Full Wellbore new-location segment 190. Filing coordinates (NAD83/WGS84, or NAD27
  shifted) were never needed.
- **Error** = map value − filed subsea (filed elevation − filed depth), in ft. Positive means the map is
  shallower than the filing.
- **Datums**: as filed, no correction.

## Headline: set A (filed after publication), interpolated

All 15 layers together give 78,665 scored wells × layer.

| Layer | Published | Contour interval ft | n | Median bias ft | P50 abs ft | P90 abs ft | MAE ft | >500 ft | >1,000 ft | Screened P90 ft | Set B n | Set B P50 | Set B P90 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Wolfcamp A (Midland) | 2020-04-20 | 250 | 11,796 | 20 | 38 | 250 | 155 | 642 | 284 | 100 | 7,231 | 34 | 172 |
| Wolfcamp B (Midland) | 2020-04-20 | 250 | 227 | −54 | 76 | 244 | 125 | 6 | 1 | 189 | 191 | 61 | 228 |
| Wolfcamp C (Midland) | 2020-04-20 | 250 | 81 | −281 | 333 | 538 | 352 | 14 | 3 | 520 | 60 | 270 | 505 |
| Wolfcamp D (Midland) | 2020-04-20 | 250 | 153 | 28 | 100 | 610 | 238 | 21 | 7 | 320 | 79 | 47 | 288 |
| Spraberry Upper (Midland) | 2021-12-13 | 200 | 16,071 | 24 | 37 | 201 | 129 | 778 | 285 | 94 | 10,465 | 35 | 160 |
| Spraberry Middle (Midland) | 2021-12-13 | 200 | 250 | 29 | 51 | 255 | 197 | 5 | 3 | 129 | 195 | 36 | 129 |
| Spraberry Lower (Midland) | 2021-03-05 | 250 | 1,606 | 37 | 53 | 360 | 137 | 34 | 9 | 140 | 539 | 55 | 435 |
| Wolfcamp A (Delaware) | 2018-09-04 | 500 | 7,981 | 30 | 61 | 397 | 214 | 634 | 198 | 165 | 4,835 | 65 | 393 |
| Wolfcamp B (Delaware) | 2018-11-29 | 500 | 145 | −6 | 85 | 323 | 130 | 1 | 1 | 282 | 123 | 83 | 304 |
| Avalon (Delaware) | 2019-03-25 | 500 | 581 | 36 | 69 | 306 | 271 | 24 | 4 | 155 | 374 | 84 | 332 |
| First Bone Spring (Delaware) | 2019-03-25 | 500 | 1,902 | 535 | 537 | 941 | 583 | 1,141 | 139 | 877 | 1,703 | 539 | 955 |
| Second Bone Spring (Delaware) | 2019-03-25 | 500 | 3,167 | 194 | 206 | 505 | 283 | 330 | 30 | 491 | 2,927 | 197 | 507 |
| Third Bone Spring (Delaware) | 2019-03-25 | 500 | 3,194 | 387 | 403 | 813 | 436 | 1,356 | 81 | 807 | 2,864 | 356 | 801 |
| Delaware Mountain Group (Delaware) | 2019-10-29 | 200 | 8,591 | 44 | 50 | 149 | 177 | 331 | 251 | 106 | 5,400 | 51 | 141 |
| Wolfcamp, top (Permian, all sub-basins) | 2017-12-19 | 400 | 22,920 | 31 | 54 | 339 | 183 | 1,548 | 601 | 155 | 13,206 | 50 | 296 |

"Screened" removes errors more than 5 MAD from the median. It is reported beside the full set, never instead of it.

## What the numbers say

1. **Where the layer and the filings name the same surface, the layers are good to about one-fifth of a contour
   interval at the median.** This covers Midland Wolfcamp A, Spraberry Upper/Middle/Lower, Delaware Wolfcamp
   A/B, Avalon, Delaware Mountain Group and Permian Wolfcamp.
   - Median absolute error is 37–85 ft (set A). The strict set B (spudded after publication) is within 15 ft of
     set A, so control-point leakage does not explain the agreement.
   - P90 is 149–397 ft. The tails are heavy: up to 642 picks per layer miss by more than 500 ft.
2. **The Bone Spring structure layers are offset from what operators file as the First, Second and Third Bone
   Spring.**
   - The median bias is systematic: +535, +194 and +387 ft, with the map shallower than the filing.
   - The offset holds in set B and survives screening (screened P90 877/491/807 ft).
   - By county (n ≥ 10), the First Bone Spring offset is 369–1,009 ft everywhere. The Second and Third Bone
     Spring are offset everywhere except Loving County: 49 and 89 ft there (n 1,195 and 1,070), against
     244–743 ft elsewhere.
   - Tops filed under the layer's interpretive names agree much better than exact names for the Second and
     Third Bone Spring: median bias 31 and 67 ft, against 210 and 408 ft for exact names. The First Bone Spring
     does not show this: 619 ft interpretive, 534 ft exact.
   - The isopachs show the same pattern: Avalon→First Bone Spring is thinner on the map than filed by a median
     405 ft, and First→Second Bone Spring is thicker by 225 ft.
   - Hypothesis, not tested here: EIA's surfaces mark a different boundary in each Bone Spring cycle (for
     example, the carbonate top rather than the sand top) than most W-2 filings do, and operators in Loving
     County file differently from the rest. Deciding test: compare the layers with the carbonate and sand
     tops picked on logs of a few dozen wells in and outside Loving County.
   - Until then, these three layers should not be used as a top at a subject well without this bias stated.
3. **Midland Wolfcamp C is biased the other way** (−281 ft median, map deeper than the filing; n = 81). It is
   consistent in set B and in the 30 November run (−262 ft).
4. **Midland Wolfcamp D and B rest on few filings** (153 and 227). Their P90 (610 and 244 ft) is less certain.
5. **Away from the basin centres, the Midland Wolfcamp A layer departs strongly from filed Wolfcamp tops.**
   Most of its scores (11,672 of 11,796) are filed under names that the layer's own matching treats as
   interpretive for Wolfcamp A, such as WOLFCAMP. County median biases:
   - on the margins: Crane −975 ft (n 102), Terry −1,158 (28), Scurry −573 (39), Garza −389 (12);
   - in the basin: Martin 20 ft (2,268), Midland 23 (2,286), Howard 7 (1,478), Upton 13 (1,604).
   On the margins, the map's Wolfcamp A and the operators' Wolfcamp top are evidently not the same pick.
6. **Extrapolated map values are worse than interpolated ones** for every layer with enough data. Set A
   extrapolated median absolute error versus interpolated:
   - Midland Wolfcamp A: 125 ft against 38 ft;
   - Delaware Wolfcamp A: 133 ft against 61 ft;
   - Permian Wolfcamp: 119 ft against 54 ft.
   An extrapolated value should carry at least that wider error.

## Datum handling and the stated expectation

No datum correction was applied. Before the run, the protocol stated that ground-datum (GL/GR) filings would show
a more positive error than rig-datum (KB/RKB/DF/RT) filings, by roughly a rig height (10–30 ft).

Set A, interpolated, median signed error by datum class:

| Layer | Ground n | Ground median bias ft | Ground P50 ft | Rig n | Rig median bias ft | Rig P50 ft | Unknown n | Ground − rig ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Wolfcamp A (Midland) | 9,743 | 25 | 42 | 2,016 | 1 | 23 | 37 | 24 |
| Wolfcamp B (Midland) | 222 | −55 | 76 | 5 | 57 | 67 | 0 | −112 |
| Wolfcamp C (Midland) | 81 | −281 | 333 | 0 | | | 0 | |
| Wolfcamp D (Midland) | 150 | 28 | 94 | 3 | −635 | 635 | 0 | 663 |
| Spraberry Upper (Midland) | 13,079 | 31 | 43 | 2,986 | −1 | 17 | 6 | 32 |
| Spraberry Middle (Midland) | 249 | 33 | 51 | 1 | −3,490 | 3,490 | 0 | 3,523 |
| Spraberry Lower (Midland) | 1,568 | 37 | 52 | 30 | 107 | 186 | 8 | −70 |
| Wolfcamp A (Delaware) | 7,727 | 32 | 62 | 252 | −16 | 36 | 2 | 48 |
| Wolfcamp B (Delaware) | 143 | −6 | 85 | 2 | −53 | 53 | 0 | 47 |
| Avalon (Delaware) | 578 | 37 | 69 | 3 | 22 | 22 | 0 | 15 |
| First Bone Spring (Delaware) | 1,886 | 535 | 537 | 16 | 440 | 440 | 0 | 95 |
| Second Bone Spring (Delaware) | 3,147 | 194 | 205 | 20 | 227 | 227 | 0 | −33 |
| Third Bone Spring (Delaware) | 3,172 | 387 | 403 | 22 | 157 | 339 | 0 | 230 |
| Delaware Mountain Group (Delaware) | 8,300 | 45 | 51 | 273 | 13 | 28 | 18 | 32 |
| Wolfcamp, top (Permian) | 20,430 | 35 | 57 | 2,426 | −4 | 34 | 64 | 39 |

- **Layers with at least 30 rig-datum filings.** The expectation holds in sign for 5 of 6: Midland Wolfcamp A
  +24, Spraberry Upper +32, Delaware Wolfcamp A +48, Delaware Mountain Group +32 and Permian Wolfcamp +39 ft.
  - Only Midland Wolfcamp A (+24 ft) is inside the stated 10–30 ft. The other four are 32–48 ft, larger than
    stated.
  - Spraberry Lower goes the other way (−70 ft, rig n = 30).
- **Rig-datum filings fit the maps better at the median in the five layers with 250 or more of them.** P50, rig
  against ground: 23 against 42 ft, 17 against 43, 36 against 62, 28 against 51, and 34 against 57.
  Ground-datum filings carry an unrecorded rig height. In Spraberry Lower (rig n = 30) the rig-datum P50 is
  worse: 186 against 52 ft.
- **The other layers have too few rig-datum filings** (1–22) for a comparison; their differences above are not
  evidence either way.

## Isopachs (secondary): set A, interpolated

Both tops are exact names from the same chosen filing. Error = map thickness − filed thickness.

| Isopach (pair) | n | Mean bias ft | Median bias ft | MAE ft | P50 abs ft | P90 abs ft | Max abs ft | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Midland Wolfcamp A → B | 70 | 109 | 67 | 119 | 69 | 291 | 568 | 1 | 0 |
| Midland Wolfcamp B → C | 75 | 212 | 213 | 251 | 213 | 460 | 947 | 7 | 0 |
| Midland Wolfcamp C → D | 41 | −232 | −312 | 269 | 315 | 408 | 482 | 0 | 0 |
| Midland Spraberry Upper → Middle | 68 | −255 | −304 | 265 | 298 | 488 | 550 | 5 | 0 |
| Midland Spraberry Middle → Lower | 124 | −171 | −72 | 192 | 78 | 430 | 810 | 5 | 0 |
| Delaware Wolfcamp A → B | 46 | 109 | 130 | 148 | 134 | 250 | 359 | 0 | 0 |
| Delaware Avalon → First Bone Spring | 172 | −388 | −405 | 388 | 405 | 586 | 886 | 29 | 0 |
| Delaware First → Second Bone Spring | 1,472 | 226 | 225 | 277 | 242 | 582 | 7,612 | 221 | 2 |
| Delaware Second → Third Bone Spring | 2,066 | −67 | −78 | 264 | 171 | 469 | 79,955 | 162 | 12 |

Only First→Second and Second→Third Bone Spring have more than 200 pairs. Every isopach shows a systematic median
bias of 67–405 ft. Filed thicknesses within one filing are therefore not a substitute for the map isopachs, nor
the reverse, without a stated bias.

## Outliers

For each layer, the full tables below list the ten largest absolute errors in set A, interpolated. None was
removed from any statistic. The largest are filing errors in the source records, visible in the listed values:

- **Depth typos:** filed depths of 99,099, 88,651, 81,250 and 67,181 ft.
- **Elevation typos:** filed elevations of 285,508, 31,878, 27,896 and 25,611 ft for wells a few thousand feet
  above sea level.
- **Implausibly shallow depths:** for example, a Delaware top filed at 52.5 ft.

These rows drive the RMSE (up to 3,143 ft) and the maximum. The P50 and P90 are robust to them, and so is the
screened set.

Wells whose filings disagree by more than 50 ft on the layer's unit ("conflicting filings") are kept in every
statistic. Counts are given per layer below; the most are 546 for Permian Wolfcamp and 475 for Spraberry Upper.

## Exclusions

Each layer's exclusions are listed under its table, by reason and set. They are counted at two levels.

**Row level.** "Depth zero or missing", "marked not encountered" and "base pick" count filed rows. They cover
every filing of every well in the counties read, whether or not the well lies on the map. The largest counts are
for depth zero or missing:

| Layer | Rows excluded for zero or missing depth |
| --- | --- |
| Midland Wolfcamp A | 21,233 |
| Permian Wolfcamp | 21,233 |
| Delaware Mountain Group | 19,268 |

Both Wolfcamp layers accept the name WOLFCAMP, so their row counts coincide.

**Well-and-set level.** The remaining reasons count wells within one set:

- **Outside the map:** for example, 8,235 set A wells for Midland Wolfcamp A.
- **No filed elevation:** 641 in set A for Midland Wolfcamp A.
- **No spud date** (set B only): 9,226 for Permian Wolfcamp.

## Comparison with the 30 November bulk run

The 30 November run (`regional-bulk-results-2026-11-30.json`, commit 8cdae44) made different choices: raw daily
files, independence by spud date, and the latest approved packet as reference. Its independent-set medians are
close to this run's set A:

| Layer | 30 Nov P50 ft | 30 Nov P90 ft | This run P50 ft | This run P90 ft |
| --- | --- | --- | --- | --- |
| Midland Wolfcamp A | 37 | 250 | 38 | 250 |
| Spraberry Upper | 37 | 200 | 37 | 201 |
| Permian Wolfcamp | 55 | 327 | 54 | 339 |
| Delaware Mountain Group | 52 | 155 | 50 | 149 |
| First Bone Spring | 544 | 992 | 537 | 941 |
| Third Bone Spring | 330 | 823 | 403 | 813 |
| Midland Wolfcamp C | 262 | 594 | 333 | 538 |

Sample sizes differ, from 0.9 times the 30 November n (Delaware Mountain Group) to 3 times (Spraberry Lower),
because the definitions differ. The difference is not decomposed here. Both runs stand. Neither was tuned to the
other.

## How MineralFlow uses this

- **`formation_profile` and `profileSubject` do not use the EIA layers as tops.** Their surface estimates come
  from filed tops (robust local planes). Their uncertainty comes from spatial block cross-validation
  (`frontend/lib/intelligence/formation/data/surface-uncertainty.json`).
- **Where the regional query states an EIA layer value, these errors are its measured uncertainty.**
  - First, Second and Third Bone Spring: report the systematic bias found here with the value.
  - Midland Wolfcamp C: likewise.
  - Midland Wolfcamp A on the basin margins: likewise.
  - Extrapolated values: use the wider extrapolated error above.

## Limitations

- **Datums.** Ground-datum filings carry an unrecorded rig height. As stated in the protocol, no rig height was
  assumed.
- **Locations.** The surface location is used for horizontal wells. The filed top of a horizontal well is
  usually picked in the pilot or the vertical section near the surface location, but not always. Horizontal
  wells have a lower P50 than vertical ones for Midland Wolfcamp A (34 against 61 ft), so this does not appear
  to inflate the error.
- **Independence.** Set A and set B guard against the filed top having been control. They cannot rule out
  that the publisher's vendor picked the same well's log earlier.
- **Where this run applies.** It scores the layers only where W-2 filings name the layer's unit. Units that
  operators rarely file by the layer's name (Midland Wolfcamp B–D, Spraberry Middle) have small samples.

## Full tables (generated by the script, unchanged)

### Wolfcamp A — Midland Basin (`eia-midland-wolfcamp-a-structure-2020`, published 2020-04-20, contour interval 250 ft)

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Set A, interpolated | 11796 | 33 | 20 | 155 | 1447 | 38 | 250 | 89985 | 642 | 284 |
| Set A, extrapolated | 2360 | -199 | -44 | 317 | 538 | 125 | 724 | 7478 | 676 | 117 |
| Set B, interpolated | 7231 | 26 | 18 | 127 | 1224 | 34 | 172 | 89985 | 309 | 136 |
| Set B, extrapolated | 1180 | -122 | -25 | 234 | 414 | 87 | 666 | 2704 | 215 | 45 |
| Set C, interpolated | 27387 | 63 | 30 | 201 | 844 | 62 | 530 | 84615 | 2876 | 1242 |
| Set C, extrapolated | 7928 | -69 | -11 | 338 | 1144 | 143 | 807 | 83002 | 1761 | 505 |

Set A interpolated, wells with conflicting filings: 197. Screened (5 MAD): 1490 removed; n 10306, median bias 19, P50 32, P90 100, MAE 43. Declustered (1-km cells): n 3985, median bias 18, P50 42, P90 363. Bootstrap 95%: median abs 37–39, median bias 19 to 21.

Set A, interpolated, by datum class, name match, dataset and profile:

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| datum ground | 9743 | 39 | 25 | 165 | 1563 | 42 | 289 | 89985 | 569 | 238 |
| datum rig | 2016 | 4 | 1 | 107 | 674 | 23 | 96 | 24360 | 71 | 46 |
| datum unknown | 37 | 79 | 64 | 141 | 209 | 90 | 341 | 668 | 2 | 0 |
| datum code GL | 7220 | 33 | 25 | 159 | 1405 | 43 | 279 | 79780 | 408 | 167 |
| datum code GR | 2523 | 56 | 24 | 184 | 1946 | 39 | 321 | 89985 | 161 | 71 |
| datum code RKB | 1903 | 8 | 1 | 96 | 678 | 22 | 89 | 24360 | 49 | 32 |
| datum code KB | 81 | 38 | 8 | 167 | 364 | 52 | 641 | 1557 | 10 | 4 |
| datum code unknown | 37 | 79 | 64 | 141 | 209 | 90 | 341 | 668 | 2 | 0 |
| datum code DF | 28 | -389 | -63 | 683 | 1018 | 357 | 1382 | 3438 | 12 | 10 |
| datum code RT | 4 | 13 | -7 | 31 | 42 | 8 | 79 | 79 | 0 | 0 |
| name interpretive | 11672 | 33 | 20 | 155 | 1454 | 38 | 252 | 89985 | 640 | 282 |
| name exact | 124 | 23 | 74 | 137 | 437 | 84 | 172 | 3438 | 2 | 2 |
| dataset completions | 10561 | 27 | 19 | 152 | 1524 | 37 | 219 | 89985 | 524 | 222 |
| dataset wellbore | 1235 | 82 | 27 | 178 | 391 | 53 | 472 | 2601 | 118 | 62 |
| profile horizontal | 8945 | 28 | 19 | 132 | 1452 | 34 | 157 | 89985 | 303 | 133 |
| profile vertical | 1708 | 45 | 22 | 249 | 1821 | 61 | 631 | 73195 | 219 | 88 |
| profile unknown | 1064 | 70 | 28 | 189 | 405 | 56 | 485 | 3438 | 104 | 58 |
| profile directional | 76 | -85 | 8 | 251 | 422 | 125 | 649 | 1721 | 13 | 3 |
| profile sidetrack | 3 | -1202 | -1535 | 1202 | 1297 | 1535 | 1558 | 1558 | 3 | 2 |

Set A, interpolated, by county (n ≥ 10):

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 103 Crane | 102 | -931 | -975 | 931 | 1041 | 970 | 1185 | 3045 | 80 | 46 |
| 105 Crockett | 109 | 23 | 17 | 230 | 353 | 128 | 562 | 1198 | 14 | 3 |
| 115 Dawson | 46 | 16 | 11 | 109 | 254 | 40 | 154 | 1285 | 2 | 1 |
| 135 Ector | 167 | -45 | 39 | 235 | 434 | 99 | 706 | 2222 | 21 | 6 |
| 165 Gaines | 23 | -234 | -7 | 398 | 632 | 179 | 1382 | 1425 | 5 | 4 |
| 169 Garza | 12 | -444 | -389 | 444 | 471 | 362 | 715 | 771 | 3 | 0 |
| 173 Glasscock | 1101 | 73 | 28 | 170 | 892 | 34 | 240 | 24360 | 63 | 37 |
| 227 Howard | 1478 | 47 | 7 | 155 | 1925 | 42 | 214 | 73195 | 52 | 25 |
| 235 Irion | 555 | 69 | 17 | 130 | 264 | 34 | 418 | 1641 | 48 | 6 |
| 317 Martin | 2268 | -4 | 20 | 82 | 646 | 31 | 106 | 25616 | 39 | 17 |
| 329 Midland | 2286 | 12 | 23 | 89 | 681 | 33 | 116 | 25048 | 34 | 12 |
| 335 Mitchell | 19 | -242 | -151 | 242 | 340 | 151 | 492 | 1162 | 1 | 1 |
| 383 Reagan | 1101 | 46 | 26 | 184 | 1099 | 35 | 285 | 24012 | 70 | 34 |
| 413 Schleicher | 24 | 344 | 144 | 479 | 658 | 273 | 1021 | 2001 | 10 | 3 |
| 415 Scurry | 39 | -515 | -573 | 526 | 595 | 573 | 879 | 1453 | 23 | 1 |
| 431 Sterling | 203 | 266 | 45 | 359 | 631 | 70 | 1282 | 2365 | 48 | 39 |
| 445 Terry | 28 | -1014 | -1158 | 1014 | 1106 | 707 | 1544 | 1558 | 27 | 14 |
| 451 Tom Green | 55 | 11 | 25 | 107 | 198 | 39 | 244 | 770 | 3 | 0 |
| 461 Upton | 1604 | 119 | 13 | 217 | 3020 | 39 | 195 | 89985 | 75 | 31 |
| 003 Andrews | 363 | 85 | 58 | 139 | 255 | 79 | 286 | 2212 | 14 | 2 |
| 033 Borden | 201 | 34 | 18 | 96 | 155 | 54 | 266 | 689 | 4 | 0 |

Ten largest absolute errors (set A, interpolated):

| API | county | filed name | depth ft | elevation ft | datum | map ft | map status | error ft | conflicting filings | dataset |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4246141627 | 461 Upton | WOLFCAMP | 99099 | 2856 | GR | -6258 | interpolated | 89985 | yes | completions |
| 4246140951 | 461 Upton | WOLFCAMP | 88651 | 2751 | GL | -6120 | interpolated | 79780 | no | completions |
| 4222737855 | 227 Howard | WOLFCAMP | 81250 | 2547 | GL | -5508 | interpolated | 73195 | no | completions |
| 4231743924 | 317 Martin | WOLFCAMP | 5870 | 25611 | GL | -5875 | interpolated | -25616 | yes | completions |
| 4232943962 | 329 Midland | WOLFCAMP | 9186 | 27896 | GR | -6338 | interpolated | -25048 | no | completions |
| 4217338892 | 173 Glasscock | WOLFCAMP | 8305 | 27100 | RKB | -5565 | interpolated | -24360 | no | completions |
| 4238338443 | 383 Reagan | WOLFCAMP | 7571 | 26680 | GR | -4903 | interpolated | -24012 | no | completions |
| 4238341587 | 383 Reagan | WOLFCAMP | 8059 | 26009 | GL | -5428 | interpolated | -23378 | no | completions |
| 4232941340 | 329 Midland | WOLFCAMP | 8920 | 19790 | GL | -6014 | interpolated | -16884 | no | completions |
| 4231742830 | 317 Martin | WOLFCAMP | 8759 | 16551 | GL | -6029 | interpolated | -13821 | no | completions |

Excluded: C: outside the map 11565; depth zero or missing 21233; A: outside the map 8235; marked not encountered 467; A: no filed elevation 641; C: no filed elevation 515; B: no filed elevation 251; B: outside the map 4883; B: no spud date 1781; base pick 7; C: no location 3; A: no location 3; B: no location 3.

### Wolfcamp B — Midland Basin (`eia-midland-wolfcamp-b-structure-2020`, published 2020-04-20, contour interval 250 ft)

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Set A, interpolated | 227 | -79 | -54 | 125 | 286 | 76 | 244 | 3490 | 6 | 1 |
| Set A, extrapolated | 67 | -54 | -37 | 246 | 461 | 224 | 302 | 3292 | 2 | 1 |
| Set B, interpolated | 191 | -50 | -48 | 94 | 138 | 61 | 228 | 804 | 1 | 0 |
| Set B, extrapolated | 47 | -122 | -154 | 254 | 526 | 200 | 302 | 3292 | 2 | 1 |
| Set C, interpolated | 236 | -7 | 6 | 133 | 264 | 70 | 334 | 2687 | 13 | 1 |
| Set C, extrapolated | 138 | 372 | 335 | 600 | 751 | 478 | 1154 | 2048 | 66 | 45 |

Set A interpolated, wells with conflicting filings: 1. Screened (5 MAD): 18 removed; n 209, median bias -52, P50 61, P90 189, MAE 82. Declustered (1-km cells): n 100, median bias -85, P50 99, P90 344. Bootstrap 95%: median abs 59–85, median bias -65 to -42.

Set A, interpolated, by datum class, name match, dataset and profile:

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| datum ground | 222 | -65 | -55 | 110 | 169 | 76 | 243 | 950 | 5 | 0 |
| datum rig | 5 | -703 | 57 | 776 | 1564 | 67 | 3490 | 3490 | 1 | 1 |
| datum code GL | 177 | -57 | -52 | 109 | 172 | 69 | 243 | 950 | 5 | 0 |
| datum code GR | 45 | -96 | -61 | 116 | 157 | 100 | 300 | 372 | 0 | 0 |
| datum code RKB | 3 | 61 | 58 | 61 | 61 | 58 | 67 | 67 | 0 | 0 |
| datum code DF | 2 | -1848 | -3490 | 1848 | 2472 | 206 | 3490 | 3490 | 1 | 1 |
| name exact | 200 | -85 | -57 | 131 | 303 | 80 | 262 | 3490 | 6 | 1 |
| name interpretive | 27 | -38 | -7 | 79 | 101 | 53 | 168 | 240 | 0 | 0 |
| dataset completions | 218 | -74 | -54 | 122 | 287 | 75 | 239 | 3490 | 5 | 1 |
| dataset wellbore | 9 | -195 | -125 | 196 | 269 | 125 | 512 | 512 | 1 | 0 |
| profile horizontal | 214 | -61 | -55 | 105 | 162 | 71 | 233 | 950 | 4 | 0 |
| profile unknown | 7 | -676 | -317 | 676 | 1346 | 317 | 3490 | 3490 | 2 | 1 |
| profile vertical | 6 | -14 | 16 | 191 | 228 | 221 | 372 | 372 | 0 | 0 |

Set A, interpolated, by county (n ≥ 10):

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 173 Glasscock | 24 | -232 | -234 | 232 | 259 | 233 | 365 | 512 | 1 | 0 |
| 317 Martin | 31 | -68 | -85 | 79 | 88 | 85 | 131 | 143 | 0 | 0 |
| 329 Midland | 23 | -140 | -101 | 215 | 330 | 118 | 652 | 950 | 4 | 0 |
| 383 Reagan | 77 | -48 | -24 | 118 | 415 | 49 | 138 | 3490 | 1 | 1 |
| 461 Upton | 61 | -41 | -24 | 73 | 98 | 48 | 168 | 270 | 0 | 0 |

Ten largest absolute errors (set A, interpolated):

| API | county | filed name | depth ft | elevation ft | datum | map ft | map status | error ft | conflicting filings | dataset |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4238310617 | 383 Reagan | WOLFCAMP B | 8089 | 6120 | DF | -5459 | interpolated | -3490 | no | completions |
| 4232941344 | 329 Midland | WOLFCAMP B | 8650 | 2824 | GL | -6776 | interpolated | -950 | no | completions |
| 4232943880 | 329 Midland | WOLFCAMP B | 8682 | 2803 | GL | -6683 | interpolated | -804 | yes | completions |
| 4232943207 | 329 Midland | WOLFCAMP B | 8978 | 2897 | GL | -6733 | interpolated | -652 | no | completions |
| 4232941307 | 329 Midland | WOLFCAMP B | 10076 | 2828 | GL | -6723 | interpolated | 525 | no | completions |
| 4217332619 | 173 Glasscock | WOLFCAMP B | 7610 | 2545 | GL | -5577 | interpolated | -512 | no | wellbore |
| 4238342155 | 383 Reagan | WOLFCAMP B | 8132.4 | 2787 | GL | -4853 | interpolated | 492 | no | completions |
| 4238342158 | 383 Reagan | WOLFCAMP B | 8076 | 2786 | GL | -4857 | interpolated | 433 | no | completions |
| 4238342156 | 383 Reagan | WOLFCAMP B | 8045.4 | 2787 | GL | -4855 | interpolated | 404 | no | completions |
| 4238341931 | 383 Reagan | WOLFCAMP B | 7547 | 2632 | GL | -5303 | interpolated | -388 | no | completions |

Excluded: C: outside the map 43; B: no spud date 8; A: outside the map 145; B: outside the map 134; marked not encountered 7; depth zero or missing 3; A: no filed elevation 22; C: no filed elevation 6; B: no filed elevation 7.

### Wolfcamp C — Midland Basin (`eia-midland-wolfcamp-c-structure-2020`, published 2020-04-20, contour interval 250 ft)

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Set A, interpolated | 81 | -282 | -281 | 352 | 442 | 333 | 538 | 1363 | 14 | 3 |
| Set A, extrapolated | 17 | -405 | -354 | 488 | 635 | 354 | 878 | 1665 | 8 | 1 |
| Set B, interpolated | 60 | -234 | -280 | 293 | 333 | 270 | 505 | 657 | 7 | 0 |
| Set B, extrapolated | 15 | -290 | -319 | 383 | 471 | 319 | 777 | 825 | 6 | 0 |
| Set C, interpolated | 112 | -494 | -448 | 590 | 708 | 450 | 1222 | 2129 | 39 | 21 |
| Set C, extrapolated | 138 | -873 | -772 | 900 | 1102 | 772 | 1789 | 2725 | 78 | 60 |

Set A interpolated, wells with conflicting filings: 3. Screened (5 MAD): 3 removed; n 78, median bias -280, P50 284, P90 520, MAE 316. Declustered (1-km cells): n 43, median bias -233, P50 284, P90 535. Bootstrap 95%: median abs 233–391, median bias -391 to -186.

Set A, interpolated, by datum class, name match, dataset and profile:

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| datum ground | 81 | -282 | -281 | 352 | 442 | 333 | 538 | 1363 | 14 | 3 |
| datum code GL | 60 | -251 | -233 | 328 | 413 | 280 | 535 | 1363 | 11 | 1 |
| datum code GR | 21 | -371 | -440 | 420 | 518 | 440 | 587 | 1288 | 3 | 2 |
| name exact | 77 | -278 | -281 | 352 | 445 | 333 | 587 | 1363 | 13 | 3 |
| name interpretive | 4 | -361 | -444 | 361 | 380 | 280 | 505 | 505 | 1 | 0 |
| dataset completions | 76 | -249 | -281 | 324 | 379 | 306 | 520 | 978 | 11 | 0 |
| dataset wellbore | 5 | -784 | -1185 | 784 | 992 | 1185 | 1363 | 1363 | 3 | 3 |
| profile horizontal | 71 | -277 | -306 | 327 | 384 | 306 | 520 | 978 | 11 | 0 |
| profile vertical | 6 | -89 | -148 | 448 | 592 | 333 | 1288 | 1288 | 1 | 1 |
| profile unknown | 4 | -658 | -1185 | 658 | 903 | 42 | 1363 | 1363 | 2 | 2 |

Set A, interpolated, by county (n ≥ 10):

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 173 Glasscock | 23 | -444 | -451 | 476 | 586 | 451 | 1185 | 1363 | 6 | 3 |
| 317 Martin | 10 | -165 | -193 | 236 | 253 | 193 | 355 | 444 | 0 | 0 |
| 383 Reagan | 21 | -81 | 6 | 215 | 258 | 172 | 408 | 520 | 2 | 0 |
| 461 Upton | 17 | -487 | -410 | 487 | 543 | 410 | 952 | 978 | 5 | 0 |

Ten largest absolute errors (set A, interpolated):

| API | county | filed name | depth ft | elevation ft | datum | map ft | map status | error ft | conflicting filings | dataset |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4217332619 | 173 Glasscock | WOLFCAMP C | 7628 | 2545 | GL | -6446 | interpolated | -1363 | no | wellbore |
| 4217332775 | 173 Glasscock | WOLFCAMP C | 7850 | 2602 | GR | -6536 | interpolated | -1288 | no | wellbore |
| 4217332790 | 173 Glasscock | WOLFCAMP C | 8010 | 2688 | GR | -6507 | interpolated | -1185 | no | wellbore |
| 4246141250 | 461 Upton | WOLFCAMP C | 8807 | 2763 | GL | -7022 | interpolated | -978 | yes | completions |
| 4246141206 | 461 Upton | WOLFCAMP C | 8835 | 2768 | GL | -7019 | interpolated | -952 | no | completions |
| 4246141421 | 461 Upton | WOLFCAMP C | 8868 | 2834 | GL | -6873 | interpolated | -839 | no | completions |
| 4246141512 | 461 Upton | WOLFCAMP C | 9206 | 2765 | GL | -7098 | interpolated | -657 | no | completions |
| 4222739589 | 227 Howard | WOLFCAMP C | 7213 | 2519 | GR | -5281 | interpolated | -587 | no | completions |
| 4246141515 | 461 Upton | WOLFCAMP C | 9325 | 2765 | GL | -7098 | interpolated | -538 | no | completions |
| 4217339078 | 173 Glasscock | WFMP C | 8628 | 2570 | GL | -6593 | interpolated | -535 | no | completions |

Excluded: A: outside the map 32; C: outside the map 71; B: outside the map 27; marked not encountered 2; B: no spud date 5; depth zero or missing 1; C: no filed elevation 3; A: no filed elevation 2; B: no filed elevation 1.

### Wolfcamp D — Midland Basin (`eia-midland-wolfcamp-d-structure-2020`, published 2020-04-20, contour interval 250 ft)

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Set A, interpolated | 153 | -14 | 28 | 238 | 443 | 100 | 610 | 2872 | 21 | 7 |
| Set A, extrapolated | 40 | 21 | -3 | 151 | 239 | 66 | 348 | 940 | 1 | 0 |
| Set B, interpolated | 79 | 74 | 30 | 124 | 237 | 47 | 288 | 1240 | 3 | 2 |
| Set B, extrapolated | 19 | 48 | -3 | 99 | 150 | 35 | 309 | 348 | 0 | 0 |
| Set C, interpolated | 1292 | 105 | 69 | 279 | 454 | 156 | 580 | 4396 | 241 | 39 |
| Set C, extrapolated | 239 | -199 | -65 | 410 | 794 | 195 | 1183 | 5224 | 39 | 26 |

Set A interpolated, wells with conflicting filings: 1. Screened (5 MAD): 18 removed; n 135, median bias 36, P50 78, P90 320, MAE 132. Declustered (1-km cells): n 110, median bias 26, P50 124, P90 644. Bootstrap 95%: median abs 72–148, median bias 17 to 47.

Set A, interpolated, by datum class, name match, dataset and profile:

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| datum ground | 150 | -7 | 28 | 232 | 441 | 94 | 576 | 2872 | 19 | 7 |
| datum rig | 3 | -346 | -635 | 540 | 568 | 635 | 693 | 693 | 2 | 0 |
| datum code GL | 97 | -34 | 28 | 215 | 452 | 100 | 459 | 2872 | 8 | 5 |
| datum code GR | 53 | 42 | 28 | 262 | 420 | 93 | 610 | 1543 | 11 | 2 |
| datum code DF | 2 | -664 | -693 | 664 | 665 | 635 | 693 | 693 | 2 | 0 |
| datum code RKB | 1 | 291 | 291 | 291 | 291 | 291 | 291 | 291 | 0 | 0 |
| name interpretive | 105 | -58 | 22 | 269 | 502 | 87 | 644 | 2872 | 19 | 6 |
| name exact | 48 | 82 | 124 | 168 | 274 | 146 | 299 | 1450 | 2 | 1 |
| dataset completions | 129 | 14 | 33 | 221 | 392 | 87 | 610 | 1642 | 16 | 6 |
| dataset wellbore | 24 | -164 | -75 | 328 | 654 | 152 | 637 | 2872 | 5 | 1 |
| profile horizontal | 82 | 29 | 28 | 162 | 388 | 51 | 299 | 2872 | 5 | 2 |
| profile vertical | 55 | 18 | 39 | 277 | 439 | 103 | 610 | 1642 | 9 | 3 |
| profile unknown | 14 | -293 | -172 | 439 | 580 | 257 | 693 | 1505 | 6 | 1 |
| profile directional | 2 | -711 | -1543 | 832 | 1094 | 120 | 1543 | 1543 | 1 | 1 |

Set A, interpolated, by county (n ≥ 10):

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 173 Glasscock | 53 | 35 | 24 | 63 | 104 | 37 | 169 | 503 | 1 | 0 |
| 317 Martin | 14 | -14 | -4 | 88 | 108 | 84 | 152 | 210 | 0 | 0 |
| 329 Midland | 12 | 6 | 20 | 45 | 52 | 36 | 75 | 104 | 0 | 0 |
| 383 Reagan | 37 | 207 | 251 | 255 | 300 | 251 | 498 | 644 | 3 | 0 |

Ten largest absolute errors (set A, interpolated):

| API | county | filed name | depth ft | elevation ft | datum | map ft | map status | error ft | conflicting filings | dataset |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4215133120 | 151 Fisher | CLINE | 4090 | 2141 | GL | -4821 | interpolated | -2872 | no | wellbore |
| 4226300191 | 263 Kent | CLINE | 5722 | 2143 | GL | -5221 | interpolated | -1642 | no | completions |
| 4226331485 | 263 Kent | CLINE | 5707 | 2061 | GR | -5189 | interpolated | -1543 | no | completions |
| 4226300250 | 263 Kent | CLINE | 5828 | 2078 | GL | -5255 | interpolated | -1505 | no | completions |
| 4244331226 | 443 Terrell | WOLFCAMP D | 4742 | 1984 | GR | -4208 | interpolated | -1450 | no | completions |
| 4223536683 | 235 Irion | CLINE/PENN SHALE | 6631 | 2068 | GL | -3323 | interpolated | 1240 | no | completions |
| 4235333704 | 353 Nolan | CLINE SHALE | 5922 | 2439 | GL | -4661 | interpolated | -1178 | no | completions |
| 4241500603 | 415 Scurry | CLINE | 6622 | 2501 | GR | -4871 | interpolated | -750 | no | completions |
| 4241504022 | 415 Scurry | CLINE | 6537 | 2413 | DF | -4817 | interpolated | -693 | no | completions |
| 4208132066 | 081 Coke | CLIONE SHALE | 5930 | 2174 | GL | -4446 | interpolated | -690 | no | wellbore |

Excluded: C: no filed elevation 11; B: no spud date 13; A: outside the map 9; C: outside the map 30; marked not encountered 15; A: no filed elevation 39; depth zero or missing 1.

### Spraberry Upper — Midland Basin (`eia-midland-spraberry-upper-structure`, published 2021-12-13, contour interval 200 ft)

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Set A, interpolated | 16071 | 22 | 24 | 129 | 854 | 37 | 201 | 68181 | 778 | 285 |
| Set A, extrapolated | 1780 | -8 | -2 | 161 | 686 | 58 | 328 | 25022 | 95 | 32 |
| Set B, interpolated | 10465 | 19 | 22 | 112 | 889 | 35 | 160 | 68181 | 348 | 159 |
| Set B, extrapolated | 1172 | -5 | -7 | 143 | 347 | 60 | 319 | 6259 | 51 | 14 |
| Set C, interpolated | 39962 | 69 | 21 | 169 | 1208 | 38 | 423 | 75425 | 3664 | 1237 |
| Set C, extrapolated | 5366 | -6 | -1 | 195 | 443 | 64 | 517 | 8512 | 555 | 253 |

Set A interpolated, wells with conflicting filings: 475. Screened (5 MAD): 1873 removed; n 14198, median bias 23, P50 32, P90 94, MAE 42. Declustered (1-km cells): n 3740, median bias 21, P50 37, P90 243. Bootstrap 95%: median abs 36–38, median bias 23 to 24.

Set A, interpolated, by datum class, name match, dataset and profile:

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| datum ground | 13079 | 27 | 31 | 129 | 620 | 43 | 218 | 24295 | 692 | 238 |
| datum rig | 2986 | 1 | -1 | 126 | 1497 | 17 | 96 | 68181 | 85 | 46 |
| datum unknown | 6 | -436 | -24 | 436 | 1039 | 13 | 2544 | 2544 | 1 | 1 |
| datum code GL | 10144 | 36 | 33 | 128 | 642 | 42 | 203 | 24295 | 528 | 191 |
| datum code GR | 2935 | -3 | 23 | 135 | 539 | 47 | 287 | 24017 | 164 | 47 |
| datum code RKB | 2906 | 2 | -1 | 122 | 1514 | 17 | 93 | 68181 | 73 | 42 |
| datum code KB | 43 | 1 | 13 | 88 | 253 | 41 | 79 | 1483 | 2 | 1 |
| datum code DF | 34 | -30 | 72 | 397 | 812 | 101 | 858 | 3446 | 9 | 2 |
| datum code unknown | 6 | -436 | -24 | 436 | 1039 | 13 | 2544 | 2544 | 1 | 1 |
| datum code RT | 3 | -899 | -8 | 908 | 1560 | 14 | 2702 | 2702 | 1 | 1 |
| name interpretive | 14829 | 24 | 25 | 132 | 886 | 37 | 204 | 68181 | 749 | 274 |
| name exact | 1242 | 2 | 12 | 88 | 263 | 35 | 145 | 4175 | 29 | 11 |
| dataset completions | 15527 | 20 | 24 | 127 | 866 | 37 | 197 | 68181 | 715 | 260 |
| dataset wellbore | 544 | 76 | 26 | 174 | 407 | 45 | 624 | 3008 | 63 | 25 |
| profile horizontal | 13897 | 21 | 24 | 119 | 880 | 36 | 174 | 68181 | 537 | 193 |
| profile vertical | 1883 | 27 | 21 | 178 | 688 | 41 | 495 | 24295 | 187 | 79 |
| profile unknown | 245 | 66 | 12 | 254 | 535 | 55 | 842 | 3446 | 45 | 9 |
| profile directional | 43 | -119 | 2 | 228 | 458 | 35 | 872 | 1516 | 7 | 3 |
| profile sidetrack | 3 | -715 | -722 | 744 | 944 | 722 | 1465 | 1465 | 2 | 1 |

Set A, interpolated, by county (n ≥ 10):

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 115 Dawson | 285 | 32 | 46 | 141 | 323 | 64 | 256 | 3008 | 9 | 7 |
| 135 Ector | 69 | 1 | 97 | 181 | 328 | 111 | 321 | 1500 | 5 | 3 |
| 165 Gaines | 12 | -19 | 30 | 353 | 574 | 65 | 895 | 1496 | 3 | 1 |
| 169 Garza | 19 | -755 | -749 | 755 | 765 | 749 | 908 | 1126 | 19 | 1 |
| 173 Glasscock | 1234 | 40 | 23 | 166 | 824 | 36 | 351 | 24384 | 64 | 51 |
| 227 Howard | 1931 | 17 | 24 | 129 | 779 | 42 | 166 | 23317 | 103 | 30 |
| 235 Irion | 311 | 70 | 18 | 125 | 277 | 47 | 253 | 2179 | 22 | 4 |
| 317 Martin | 4007 | -21 | 22 | 107 | 836 | 31 | 118 | 24295 | 93 | 62 |
| 329 Midland | 3792 | 33 | 20 | 105 | 397 | 35 | 227 | 17202 | 169 | 41 |
| 383 Reagan | 1692 | 10 | 22 | 124 | 871 | 29 | 181 | 24017 | 79 | 35 |
| 445 Terry | 22 | -928 | -761 | 928 | 1015 | 745 | 1483 | 1516 | 20 | 7 |
| 461 Upton | 1895 | 76 | 30 | 181 | 1607 | 56 | 331 | 68181 | 149 | 32 |
| 003 Andrews | 410 | 84 | 57 | 99 | 181 | 60 | 192 | 1141 | 12 | 5 |
| 033 Borden | 369 | 100 | 49 | 157 | 307 | 66 | 406 | 2246 | 31 | 6 |

Ten largest absolute errors (set A, interpolated):

| API | county | filed name | depth ft | elevation ft | datum | map ft | map status | error ft | conflicting filings | dataset |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4246142979 | 461 Upton | SPRABERRY | 75442.3 | 2767 | RKB | -4495 | interpolated | 68181 | yes | completions |
| 4217338892 | 173 Glasscock | SPRABERRY | 6777 | 27100 | RKB | -4061 | interpolated | -24384 | no | completions |
| 4231734301 | 317 Martin | SPRAYBERRY | 7410 | 27019 | GL | -4686 | interpolated | -24295 | no | completions |
| 4238338443 | 383 Reagan | SPRABERRY | 6011 | 26680 | GR | -3348 | interpolated | -24017 | no | completions |
| 4231745692 | 317 Martin | SPRABERRY | 7377 | 26217 | RKB | -4647 | interpolated | -23487 | no | completions |
| 4238341587 | 383 Reagan | SPRABERRY | 6496 | 26009 | GL | -3840 | interpolated | -23353 | no | completions |
| 4222741007 | 227 Howard | SPRABERRY | 6488 | 25965 | GL | -3840 | interpolated | -23317 | no | completions |
| 4231745689 | 317 Martin | SPRABERRY | 7349 | 25988 | RKB | -4646 | interpolated | -23285 | no | completions |
| 4222741435 | 227 Howard | SPRABERRY | 5137 | 24909 | GL | -2639 | interpolated | -22411 | no | completions |
| 4231742491 | 317 Martin | SPRABERRY | 8338 | 21835 | GL | -5288 | interpolated | -18785 | no | completions |

Excluded: depth zero or missing 5825; marked not encountered 405; A: no filed elevation 327; B: no filed elevation 142; A: outside the map 45; B: outside the map 32; C: outside the map 122; C: no filed elevation 633; B: no spud date 124; C: no location 2.

### Spraberry Middle — Midland Basin (`eia-midland-spraberry-middle-structure`, published 2021-12-13, contour interval 200 ft)

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Set A, interpolated | 250 | -59 | 29 | 197 | 1450 | 51 | 255 | 22445 | 5 | 3 |
| Set A, extrapolated | 70 | 1 | -9 | 88 | 118 | 68 | 196 | 322 | 0 | 0 |
| Set B, interpolated | 195 | -95 | 20 | 168 | 1609 | 36 | 129 | 22445 | 1 | 1 |
| Set B, extrapolated | 55 | 11 | 16 | 90 | 124 | 68 | 254 | 322 | 0 | 0 |
| Set C, interpolated | 590 | 148 | 160 | 194 | 281 | 184 | 373 | 2963 | 16 | 2 |
| Set C, extrapolated | 24 | -45 | -11 | 285 | 419 | 169 | 564 | 1328 | 4 | 1 |

Set A interpolated, wells with conflicting filings: 2. Screened (5 MAD): 32 removed; n 218, median bias 24, P50 43, P90 129, MAE 54. Declustered (1-km cells): n 100, median bias 53, P50 71, P90 399. Bootstrap 95%: median abs 44–55, median bias 20 to 48.

Set A, interpolated, by datum class, name match, dataset and profile:

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| datum ground | 249 | -45 | 33 | 184 | 1435 | 51 | 255 | 22445 | 4 | 2 |
| datum rig | 1 | -3490 | -3490 | 3490 | 3490 | 3490 | 3490 | 3490 | 1 | 1 |
| datum code GL | 188 | -95 | 10 | 204 | 1649 | 37 | 240 | 22445 | 4 | 2 |
| datum code GR | 61 | 108 | 60 | 123 | 167 | 78 | 318 | 453 | 0 | 0 |
| datum code DF | 1 | -3490 | -3490 | 3490 | 3490 | 3490 | 3490 | 3490 | 1 | 1 |
| name exact | 249 | -61 | 29 | 197 | 1452 | 51 | 255 | 22445 | 5 | 3 |
| name interpretive | 1 | 361 | 361 | 361 | 361 | 361 | 361 | 361 | 0 | 0 |
| dataset completions | 240 | -57 | 25 | 192 | 1472 | 49 | 255 | 22445 | 4 | 2 |
| dataset wellbore | 10 | -121 | 81 | 320 | 709 | 90 | 240 | 2208 | 1 | 1 |
| profile horizontal | 215 | -80 | 20 | 166 | 1533 | 43 | 154 | 22445 | 1 | 1 |
| profile vertical | 29 | 171 | 267 | 324 | 504 | 295 | 511 | 2208 | 3 | 1 |
| profile unknown | 6 | -443 | 138 | 720 | 1434 | 192 | 3490 | 3490 | 1 | 1 |

Set A, interpolated, by county (n ≥ 10):

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 173 Glasscock | 16 | 3 | -9 | 26 | 45 | 15 | 55 | 154 | 0 | 0 |
| 317 Martin | 113 | 26 | 22 | 67 | 101 | 44 | 185 | 325 | 0 | 0 |
| 329 Midland | 65 | -14 | 48 | 94 | 284 | 52 | 142 | 2208 | 1 | 1 |
| 383 Reagan | 15 | -167 | 26 | 299 | 907 | 28 | 267 | 3490 | 1 | 1 |
| 461 Upton | 13 | 341 | 308 | 341 | 360 | 308 | 511 | 519 | 2 | 0 |

Ten largest absolute errors (set A, interpolated):

| API | county | filed name | depth ft | elevation ft | datum | map ft | map status | error ft | conflicting filings | dataset |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4222741435 | 227 Howard | MIDDLE SPRABERRY | 5407 | 24909 | GL | -2943 | interpolated | -22445 | no | completions |
| 4238310617 | 383 Reagan | MIDDLE SPRAYBERRY | 6327 | 6120 | DF | -3697 | interpolated | -3490 | no | completions |
| 4232936319 | 329 Midland | MIDDLE SPRABERRY | 6000 | 2917 | GL | -5291 | interpolated | -2208 | no | wellbore |
| 4246134265 | 461 Upton | MIDDLE SPRABERRY | 7872 | 2740 | GL | -4613 | interpolated | 519 | no | completions |
| 4246134271 | 461 Upton | MIDDLE SPRABERRY | 7830 | 2741 | GL | -4578 | interpolated | 511 | no | completions |
| 4246134069 | 461 Upton | MID SPRABERRY | 7553 | 2679 | GR | -4421 | interpolated | 453 | no | completions |
| 4203331556 | 033 Borden | MIDDLE SPRABERRY | 6890 | 2588 | GR | -3851 | interpolated | 451 | no | completions |
| 4246134064 | 461 Upton | MIDDLE SPRABERRY | 7524 | 2679 | GL | -4406 | interpolated | 439 | no | completions |
| 4203300650 | 033 Borden | MIDDLE SPRABERRY | 7079 | 2665 | GR | -4005 | interpolated | 409 | no | completions |
| 4246134074 | 461 Upton | MIDDLE SPRABERRY | 7376 | 2657 | GL | -4319 | interpolated | 400 | no | completions |

Excluded: C: no filed elevation 14; B: no spud date 4; C: outside the map 40; A: outside the map 3; B: outside the map 1; marked not encountered 6.

### Spraberry Lower — Midland Basin (`eia-midland-spraberry-lower-structure`, published 2021-03-05, contour interval 250 ft)

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Set A, interpolated | 1606 | 48 | 37 | 137 | 614 | 53 | 360 | 22388 | 34 | 9 |
| Set A, extrapolated | 247 | 36 | 7 | 217 | 387 | 140 | 415 | 3218 | 15 | 9 |
| Set B, interpolated | 539 | 61 | 50 | 180 | 1001 | 55 | 435 | 22388 | 15 | 3 |
| Set B, extrapolated | 84 | 110 | 41 | 221 | 263 | 205 | 402 | 526 | 1 | 0 |
| Set C, interpolated | 11501 | 29 | 20 | 124 | 744 | 59 | 236 | 74255 | 309 | 74 |
| Set C, extrapolated | 1766 | -36 | -3 | 186 | 314 | 127 | 376 | 4663 | 93 | 31 |

Set A interpolated, wells with conflicting filings: 20. Screened (5 MAD): 271 removed; n 1335, median bias 31, P50 42, P90 140, MAE 58. Declustered (1-km cells): n 1013, median bias 27, P50 52, P90 327. Bootstrap 95%: median abs 49–56, median bias 33 to 41.

Set A, interpolated, by datum class, name match, dataset and profile:

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| datum ground | 1568 | 48 | 37 | 134 | 614 | 52 | 358 | 22388 | 30 | 8 |
| datum rig | 30 | 77 | 107 | 337 | 700 | 186 | 543 | 3446 | 4 | 1 |
| datum unknown | 8 | -25 | -41 | 34 | 38 | 38 | 55 | 55 | 0 | 0 |
| datum code GL | 1312 | 39 | 35 | 131 | 665 | 50 | 322 | 22388 | 25 | 8 |
| datum code GR | 256 | 92 | 49 | 146 | 212 | 79 | 444 | 566 | 5 | 0 |
| datum code RKB | 21 | 216 | 259 | 240 | 312 | 259 | 447 | 818 | 2 | 0 |
| datum code unknown | 8 | -25 | -41 | 34 | 38 | 38 | 55 | 55 | 0 | 0 |
| datum code KB | 5 | 100 | 48 | 165 | 207 | 162 | 324 | 324 | 0 | 0 |
| datum code DF | 4 | -679 | -36 | 1062 | 1763 | 36 | 3446 | 3446 | 2 | 1 |
| name exact | 1599 | 47 | 36 | 136 | 615 | 53 | 358 | 22388 | 34 | 9 |
| name interpretive | 7 | 326 | 344 | 327 | 359 | 344 | 481 | 481 | 0 | 0 |
| dataset completions | 1445 | 48 | 38 | 141 | 646 | 53 | 368 | 22388 | 32 | 9 |
| dataset wellbore | 161 | 47 | 24 | 99 | 154 | 48 | 248 | 699 | 2 | 0 |
| profile vertical | 846 | 31 | 24 | 106 | 230 | 49 | 229 | 4115 | 14 | 5 |
| profile horizontal | 673 | 72 | 49 | 171 | 900 | 55 | 430 | 22388 | 17 | 3 |
| profile unknown | 84 | 31 | 19 | 183 | 432 | 79 | 437 | 3446 | 3 | 1 |
| profile directional | 3 | 132 | 145 | 136 | 171 | 145 | 257 | 257 | 0 | 0 |

Set A, interpolated, by county (n ≥ 10):

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 115 Dawson | 18 | 97 | 34 | 146 | 279 | 42 | 360 | 1036 | 1 | 1 |
| 173 Glasscock | 162 | 53 | 37 | 104 | 260 | 44 | 270 | 2661 | 7 | 1 |
| 227 Howard | 189 | -48 | 44 | 198 | 1634 | 47 | 118 | 22388 | 4 | 1 |
| 235 Irion | 18 | -25 | 6 | 150 | 266 | 45 | 566 | 801 | 2 | 0 |
| 317 Martin | 446 | 91 | 37 | 139 | 318 | 41 | 434 | 4115 | 8 | 3 |
| 329 Midland | 320 | 77 | 47 | 116 | 216 | 63 | 285 | 2263 | 4 | 2 |
| 383 Reagan | 185 | 8 | 27 | 120 | 295 | 61 | 276 | 3446 | 2 | 1 |
| 461 Upton | 200 | -9 | -3 | 125 | 172 | 107 | 261 | 951 | 3 | 0 |
| 033 Borden | 36 | 214 | 31 | 238 | 333 | 62 | 496 | 818 | 3 | 0 |
| 003 Andrews | 20 | 85 | -17 | 157 | 224 | 46 | 388 | 410 | 0 | 0 |

Ten largest absolute errors (set A, interpolated):

| API | county | filed name | depth ft | elevation ft | datum | map ft | map status | error ft | conflicting filings | dataset |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4222741435 | 227 Howard | LOWER SPRABERRY | 5649 | 24909 | GL | -3128 | interpolated | -22388 | no | completions |
| 4231736160 | 317 Martin | LOWER SPRABERRY | 7224 | 6728 | GL | -4611 | interpolated | -4115 | no | completions |
| 4238310617 | 383 Reagan | LOWER SPRAYBERRRY | 6669 | 6120 | DF | -3995 | interpolated | -3446 | no | completions |
| 4231743668 | 317 Martin | LOWER SPRABERRY | 4910 | 2733 | GL | -5149 | interpolated | -2972 | no | completions |
| 4217338570 | 173 Glasscock | LOWER SPRABERRY | 4754 | 2592 | GL | -4823 | interpolated | -2661 | no | completions |
| 4232936319 | 329 Midland | LOWER SPRABERRY | 6100 | 2917 | GL | -5446 | interpolated | -2263 | no | completions |
| 4232934237 | 329 Midland | TOP LOWER SPRABERRY | 9103 | 2732 | GL | -5195 | interpolated | 1176 | no | completions |
| 4211532880 | 115 Dawson | LOWER SPRABERRY | 8402 | 2838 | GL | -4528 | interpolated | 1036 | no | completions |
| 4231735031 | 317 Martin | LOWER SPRABERRY | 7828 | 3736 | GL | -5103 | interpolated | -1011 | no | completions |
| 4232934284 | 329 Midland | LOWER SPRABERRY | 6870 | 2689 | GL | -5139 | interpolated | -958 | no | completions |

Excluded: marked not encountered 161; C: no filed elevation 111; B: no spud date 45; A: outside the map 7; C: outside the map 118; A: no filed elevation 16; depth zero or missing 7; B: no filed elevation 3; B: outside the map 1.

### Wolfcamp A — Delaware Basin (`eia-delaware-wolfcamp-a-structure`, published 2018-09-04, contour interval 500 ft)

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Set A, interpolated | 7981 | 36 | 30 | 214 | 1931 | 61 | 397 | 130073 | 634 | 198 |
| Set A, extrapolated | 1021 | -250 | -40 | 470 | 1058 | 133 | 1302 | 10231 | 195 | 118 |
| Set B, interpolated | 4835 | 50 | 32 | 229 | 2426 | 65 | 393 | 130073 | 370 | 94 |
| Set B, extrapolated | 656 | -274 | -49 | 484 | 1124 | 123 | 1550 | 10231 | 117 | 76 |
| Set C, interpolated | 3782 | 21 | 29 | 229 | 672 | 60 | 477 | 10979 | 370 | 212 |
| Set C, extrapolated | 476 | -540 | -87 | 1151 | 3320 | 298 | 3234 | 62553 | 205 | 167 |

Set A interpolated, wells with conflicting filings: 343. Screened (5 MAD): 980 removed; n 7001, median bias 29, P50 51, P90 165, MAE 71. Declustered (1-km cells): n 2414, median bias 33, P50 63, P90 379. Bootstrap 95%: median abs 59–63, median bias 28 to 32.

Set A, interpolated, by datum class, name match, dataset and profile:

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| datum ground | 7727 | 37 | 32 | 215 | 1960 | 62 | 393 | 130073 | 608 | 189 |
| datum rig | 252 | 0 | -16 | 210 | 600 | 36 | 501 | 4605 | 26 | 9 |
| datum unknown | 2 | 38 | 21 | 38 | 42 | 21 | 55 | 55 | 0 | 0 |
| datum code GL | 5780 | 50 | 30 | 226 | 2249 | 59 | 406 | 130073 | 472 | 126 |
| datum code GR | 1947 | -1 | 42 | 182 | 477 | 74 | 327 | 6109 | 136 | 63 |
| datum code RKB | 154 | 4 | -21 | 324 | 766 | 74 | 637 | 4605 | 26 | 9 |
| datum code KB | 93 | -9 | -9 | 20 | 26 | 17 | 37 | 96 | 0 | 0 |
| datum code DF | 4 | 65 | 12 | 238 | 273 | 290 | 347 | 347 | 0 | 0 |
| datum code unknown | 2 | 38 | 21 | 38 | 42 | 21 | 55 | 55 | 0 | 0 |
| datum code RT | 1 | -87 | -87 | 87 | 87 | 87 | 87 | 87 | 0 | 0 |
| name interpretive | 7836 | 34 | 29 | 215 | 1949 | 61 | 404 | 130073 | 630 | 198 |
| name exact | 145 | 117 | 102 | 160 | 210 | 134 | 328 | 734 | 4 | 0 |
| dataset completions | 5653 | 36 | 32 | 235 | 2275 | 64 | 408 | 130073 | 458 | 140 |
| dataset wellbore | 2328 | 34 | 27 | 164 | 471 | 54 | 375 | 9055 | 176 | 58 |
| profile horizontal | 5579 | 45 | 32 | 225 | 2283 | 64 | 386 | 130073 | 422 | 108 |
| profile unknown | 2273 | 34 | 25 | 162 | 445 | 53 | 375 | 7817 | 171 | 55 |
| profile vertical | 118 | -256 | 35 | 647 | 1320 | 80 | 2042 | 6109 | 35 | 29 |
| profile directional | 10 | -1180 | -1901 | 1238 | 1565 | 1897 | 2090 | 2253 | 6 | 6 |
| profile sidetrack | 1 | -47 | -47 | 47 | 47 | 47 | 47 | 47 | 0 | 0 |

Set A, interpolated, by county (n ≥ 10):

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 109 Culberson | 967 | 41 | 25 | 115 | 351 | 44 | 209 | 4857 | 26 | 15 |
| 301 Loving | 2171 | -49 | 8 | 147 | 825 | 46 | 205 | 22296 | 135 | 41 |
| 371 Pecos | 189 | 378 | 317 | 492 | 758 | 357 | 972 | 2989 | 75 | 17 |
| 389 Reeves | 3874 | 90 | 40 | 230 | 2660 | 65 | 401 | 130073 | 288 | 70 |
| 475 Ward | 573 | -28 | 65 | 271 | 572 | 119 | 553 | 4506 | 65 | 27 |
| 495 Winkler | 207 | -265 | 115 | 689 | 1481 | 218 | 2536 | 10659 | 45 | 28 |

Ten largest absolute errors (set A, interpolated):

| API | county | filed name | depth ft | elevation ft | datum | map ft | map status | error ft | conflicting filings | dataset |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4238939277 | 389 Reeves | WOLFCAMP | 140453 | 2868 | GL | -7512 | interpolated | 130073 | yes | completions |
| 4238941648 | 389 Reeves | WOLFCAMP | 98290 | 2893 | GL | -6960 | interpolated | 88437 | no | completions |
| 4238941832 | 389 Reeves | WOLFCAMP | 9285 | 31878 | GL | -6103 | interpolated | -28696 | no | completions |
| 4238937563 | 389 Reeves | WOLFCAMP | 10148 | 28887 | GL | -7211 | interpolated | -25950 | no | completions |
| 4238938694 | 389 Reeves | WOLFCAMP | 10387 | 26003 | GL | -7714 | interpolated | -23330 | no | completions |
| 4230137450 | 301 Loving | WOLFCAMP | 9575 | 23252 | GL | -8619 | interpolated | -22296 | no | completions |
| 4230135232 | 301 Loving | WOLFCAMP | 11593 | 22856 | GL | -8671 | interpolated | -19934 | no | completions |
| 4230133227 | 301 Loving | WOLFCAMP | 11386 | 21769 | GL | -8676 | interpolated | -19059 | no | completions |
| 4249535059 | 495 Winkler | WOLFCAMP | 1192.51 | 2953 | GL | -8898 | interpolated | -10659 | yes | completions |
| 4238937038 | 389 Reeves | WOLFCAMP | 385 | 2788 | GL | -6652 | interpolated | -9055 | yes | wellbore |

Excluded: A: outside the map 19013; C: outside the map 38455; depth zero or missing 21233; marked not encountered 467; A: no filed elevation 728; B: no filed elevation 324; B: outside the map 10651; C: no filed elevation 454; B: no spud date 7398; base pick 7; C: no location 3; A: no location 3; B: no location 3.

### Wolfcamp B — Delaware Basin (`eia-delaware-wolfcamp-b-structure`, published 2018-11-29, contour interval 500 ft)

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Set A, interpolated | 145 | -3 | -6 | 130 | 192 | 85 | 323 | 1000 | 1 | 1 |
| Set A, extrapolated | 12 | -183 | -48 | 229 | 531 | 52 | 229 | 1797 | 1 | 1 |
| Set B, interpolated | 123 | 10 | 2 | 123 | 189 | 83 | 304 | 1000 | 1 | 1 |
| Set B, extrapolated | 11 | -180 | -15 | 230 | 551 | 52 | 229 | 1797 | 1 | 1 |
| Set C, interpolated | 13 | -182 | -214 | 268 | 292 | 245 | 432 | 446 | 0 | 0 |
| Set C, extrapolated | 1 | -785 | -785 | 785 | 785 | 785 | 785 | 785 | 1 | 0 |

Set A interpolated, wells with conflicting filings: 0. Screened (5 MAD): 4 removed; n 141, median bias -6, P50 84, P90 282, MAE 116. Declustered (1-km cells): n 86, median bias -16, P50 93, P90 313. Bootstrap 95%: median abs 69–105, median bias -19 to 13.

Set A, interpolated, by datum class, name match, dataset and profile:

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| datum ground | 143 | -3 | -6 | 130 | 193 | 85 | 323 | 1000 | 1 | 1 |
| datum rig | 2 | 44 | -53 | 96 | 106 | 53 | 140 | 140 | 0 | 0 |
| datum code GL | 130 | -4 | -2 | 127 | 194 | 83 | 313 | 1000 | 1 | 1 |
| datum code GR | 13 | 3 | -85 | 155 | 183 | 115 | 323 | 378 | 0 | 0 |
| datum code RKB | 2 | 44 | -53 | 96 | 106 | 53 | 140 | 140 | 0 | 0 |
| name exact | 140 | 7 | -2 | 120 | 181 | 84 | 282 | 1000 | 1 | 1 |
| name interpretive | 5 | -269 | -422 | 382 | 387 | 422 | 446 | 446 | 0 | 0 |
| dataset completions | 129 | 11 | 2 | 122 | 186 | 83 | 304 | 1000 | 1 | 1 |
| dataset wellbore | 16 | -117 | -113 | 193 | 237 | 117 | 432 | 446 | 0 | 0 |
| profile horizontal | 128 | 7 | 2 | 127 | 192 | 84 | 323 | 1000 | 1 | 1 |
| profile unknown | 13 | -93 | -99 | 171 | 213 | 117 | 422 | 446 | 0 | 0 |
| profile vertical | 4 | -14 | -48 | 64 | 71 | 48 | 100 | 100 | 0 | 0 |

Set A, interpolated, by county (n ≥ 10):

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 109 Culberson | 15 | 219 | 211 | 225 | 251 | 211 | 378 | 482 | 0 | 0 |
| 389 Reeves | 77 | -27 | -15 | 81 | 149 | 51 | 147 | 1000 | 1 | 1 |
| 475 Ward | 30 | -31 | 13 | 142 | 188 | 89 | 282 | 464 | 0 | 0 |
| 495 Winkler | 14 | 90 | -27 | 204 | 252 | 132 | 431 | 456 | 0 | 0 |

Ten largest absolute errors (set A, interpolated):

| API | county | filed name | depth ft | elevation ft | datum | map ft | map status | error ft | conflicting filings | dataset |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4238941935 | 389 Reeves | WOLFCAMP B | 10444 | 3731 | GL | -7713 | interpolated | -1000 | no | completions |
| 4210934179 | 109 Culberson | WOLFCAMP B | 8885 | 3470 | GL | -4933 | interpolated | 482 | no | completions |
| 4247538329 | 475 Ward | WOLFCAMP B | 10930 | 3090 | GL | -8304 | interpolated | -464 | no | completions |
| 4249534934 | 495 Winkler | WOLFCAMP B | 11868 | 2273 | GL | -9139 | interpolated | 456 | no | completions |
| 4247538507 | 475 Ward | WOLFCAMP B | 10925 | 3090 | GL | -8282 | interpolated | -447 | no | completions |
| 4230132048 | 301 Loving | WOLFCAMP_SH_B | 10978 | 2732 | GL | -8692 | interpolated | -446 | no | wellbore |
| 4230132053 | 301 Loving | WOLFCAMP_SH_B | 10991 | 2731 | GL | -8692 | interpolated | -432 | no | wellbore |
| 4249535079 | 495 Winkler | WOLFCAMP B | 12441 | 2883 | GL | -9127 | interpolated | 431 | no | completions |
| 4230132046 | 301 Loving | WOLFCAMP BETA | 11004 | 2736 | GL | -8690 | interpolated | -422 | no | wellbore |
| 4249535077 | 495 Winkler | WOLFCAMP B | 12423 | 2882 | GL | -9128 | interpolated | 413 | no | completions |

Excluded: A: outside the map 308; C: outside the map 390; B: no spud date 33; B: outside the map 270; marked not encountered 7; depth zero or missing 3; A: no filed elevation 23; C: no filed elevation 5; B: no filed elevation 20.

### Avalon (Bone Spring) — Delaware Basin (`eia-delaware-bonespring_avalon-structure`, published 2019-03-25, contour interval 500 ft)

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Set A, interpolated | 581 | 104 | 36 | 271 | 2792 | 69 | 306 | 60682 | 24 | 4 |
| Set A, extrapolated | 64 | -124 | -86 | 197 | 401 | 90 | 497 | 2604 | 6 | 1 |
| Set B, interpolated | 374 | -26 | 49 | 209 | 1498 | 84 | 332 | 28625 | 20 | 2 |
| Set B, extrapolated | 36 | -186 | -74 | 248 | 508 | 102 | 546 | 2604 | 5 | 1 |
| Set C, interpolated | 327 | 129 | 46 | 192 | 391 | 86 | 448 | 3387 | 17 | 7 |
| Set C, extrapolated | 34 | 16 | -50 | 182 | 244 | 116 | 479 | 617 | 2 | 0 |

Set A interpolated, wells with conflicting filings: 9. Screened (5 MAD): 45 removed; n 536, median bias 32, P50 63, P90 155, MAE 79. Declustered (1-km cells): n 209, median bias 37, P50 73, P90 326. Bootstrap 95%: median abs 63–77, median bias 24 to 44.

Set A, interpolated, by datum class, name match, dataset and profile:

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| datum ground | 578 | 104 | 37 | 272 | 2799 | 69 | 320 | 60682 | 24 | 4 |
| datum rig | 3 | 19 | 22 | 19 | 20 | 22 | 23 | 23 | 0 | 0 |
| datum code GL | 354 | 144 | 22 | 379 | 3574 | 71 | 322 | 60682 | 14 | 4 |
| datum code GR | 224 | 42 | 44 | 103 | 175 | 64 | 194 | 939 | 10 | 0 |
| datum code KB | 2 | 18 | 13 | 18 | 18 | 13 | 23 | 23 | 0 | 0 |
| datum code RKB | 1 | 22 | 22 | 22 | 22 | 22 | 22 | 22 | 0 | 0 |
| name exact | 479 | 111 | 36 | 298 | 3073 | 68 | 245 | 60682 | 20 | 4 |
| name interpretive | 102 | 73 | 37 | 143 | 225 | 88 | 427 | 939 | 4 | 0 |
| dataset completions | 423 | 122 | 39 | 340 | 3270 | 75 | 332 | 60682 | 23 | 3 |
| dataset wellbore | 158 | 55 | 31 | 84 | 164 | 47 | 142 | 1522 | 1 | 1 |
| profile horizontal | 440 | 122 | 43 | 331 | 3207 | 81 | 326 | 60682 | 23 | 3 |
| profile unknown | 127 | 35 | 13 | 69 | 108 | 43 | 126 | 429 | 0 | 0 |
| profile vertical | 14 | 177 | 30 | 198 | 435 | 35 | 432 | 1522 | 1 | 1 |

Set A, interpolated, by county (n ≥ 10):

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 109 Culberson | 213 | 72 | 48 | 98 | 172 | 59 | 161 | 939 | 9 | 0 |
| 301 Loving | 133 | 13 | -5 | 108 | 158 | 87 | 200 | 889 | 2 | 0 |
| 371 Pecos | 13 | 93 | 70 | 93 | 113 | 70 | 142 | 296 | 0 | 0 |
| 389 Reeves | 181 | 252 | 49 | 611 | 4992 | 64 | 306 | 60682 | 6 | 3 |
| 475 Ward | 36 | -98 | 45 | 279 | 487 | 150 | 595 | 2352 | 7 | 1 |

Ten largest absolute errors (set A, interpolated):

| API | county | filed name | depth ft | elevation ft | datum | map ft | map status | error ft | conflicting filings | dataset |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4238933220 | 389 Reeves | AVALON | 67181 | 2877 | GL | -3622 | interpolated | 60682 | no | completions |
| 4238941832 | 389 Reeves | AVALON | 6401 | 31878 | GL | -3148 | interpolated | -28625 | no | completions |
| 4247538156 | 475 Ward | AVALON | 5923 | 2612 | GL | -5663 | interpolated | -2352 | no | completions |
| 4238933187 | 389 Reeves | AVALON | 9701 | 2709 | GL | -5470 | interpolated | 1522 | no | wellbore |
| 4238941935 | 389 Reeves | AVALON | 7480 | 3731 | GL | -4731 | interpolated | -982 | no | completions |
| 4238933503 | 389 Reeves | AVALON | 8354 | 2682 | GL | -4711 | interpolated | 961 | no | completions |
| 4210934175 | 109 Culberson | AVALON UPPER | 4386 | 3467 | GR | -1858 | interpolated | -939 | no | completions |
| 4230134972 | 301 Loving | AVALON | 9998 | 3156 | GL | -5953 | interpolated | 889 | no | completions |
| 4210934329 | 109 Culberson | AVALON UPPER | 5893 | 3646 | GL | -1416 | interpolated | 831 | yes | completions |
| 4247537925 | 475 Ward | AVALON | 9308 | 2830 | GR | -5764 | interpolated | 714 | no | completions |

Excluded: marked not encountered 10; B: no spud date 144; C: no filed elevation 9; A: no filed elevation 45; B: no filed elevation 32; depth zero or missing 6; C: outside the map 3.

### First Bone Spring — Delaware Basin (`eia-delaware-firstbonespring-structure`, published 2019-03-25, contour interval 500 ft)

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Set A, interpolated | 1902 | 542 | 535 | 583 | 683 | 537 | 941 | 7038 | 1141 | 139 |
| Set A, extrapolated | 314 | 354 | 475 | 624 | 1528 | 499 | 1071 | 22619 | 157 | 48 |
| Set B, interpolated | 1703 | 548 | 537 | 585 | 686 | 539 | 955 | 7038 | 1041 | 124 |
| Set B, extrapolated | 269 | 350 | 455 | 622 | 1621 | 472 | 1064 | 22619 | 128 | 41 |
| Set C, interpolated | 361 | 556 | 646 | 623 | 693 | 646 | 915 | 2533 | 248 | 21 |
| Set C, extrapolated | 99 | 485 | 624 | 603 | 722 | 627 | 1052 | 2377 | 58 | 10 |

Set A interpolated, wells with conflicting filings: 28. Screened (5 MAD): 106 removed; n 1796, median bias 537, P50 537, P90 877, MAE 559. Declustered (1-km cells): n 564, median bias 539, P50 545, P90 946. Bootstrap 95%: median abs 527–547, median bias 526 to 546.

Set A, interpolated, by datum class, name match, dataset and profile:

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| datum ground | 1886 | 542 | 535 | 583 | 683 | 537 | 948 | 7038 | 1134 | 139 |
| datum rig | 16 | 530 | 440 | 535 | 596 | 440 | 866 | 897 | 7 | 0 |
| datum code GL | 1257 | 538 | 533 | 591 | 710 | 535 | 969 | 7038 | 746 | 98 |
| datum code GR | 629 | 550 | 537 | 567 | 627 | 537 | 853 | 3036 | 388 | 41 |
| datum code RKB | 13 | 551 | 601 | 557 | 626 | 601 | 866 | 897 | 7 | 0 |
| datum code KB | 2 | 422 | 404 | 422 | 422 | 404 | 440 | 440 | 0 | 0 |
| datum code DF | 1 | 470 | 470 | 470 | 470 | 470 | 470 | 470 | 0 | 0 |
| name exact | 1753 | 539 | 534 | 582 | 685 | 535 | 921 | 7038 | 1047 | 123 |
| name interpretive | 149 | 572 | 619 | 588 | 650 | 619 | 1005 | 1189 | 94 | 16 |
| dataset completions | 1776 | 548 | 538 | 586 | 687 | 540 | 958 | 7038 | 1086 | 133 |
| dataset wellbore | 126 | 463 | 476 | 534 | 621 | 478 | 766 | 2533 | 55 | 6 |
| profile horizontal | 1775 | 548 | 538 | 586 | 685 | 540 | 955 | 7038 | 1085 | 131 |
| profile unknown | 104 | 461 | 476 | 546 | 644 | 478 | 797 | 2533 | 45 | 6 |
| profile vertical | 23 | 465 | 447 | 533 | 649 | 447 | 917 | 1489 | 11 | 2 |

Set A, interpolated, by county (n ≥ 10):

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 109 Culberson | 297 | 470 | 451 | 471 | 539 | 451 | 556 | 3493 | 68 | 2 |
| 301 Loving | 563 | 595 | 586 | 641 | 716 | 587 | 999 | 4522 | 430 | 55 |
| 371 Pecos | 38 | 623 | 369 | 628 | 772 | 369 | 1241 | 1249 | 19 | 12 |
| 389 Reeves | 745 | 508 | 535 | 568 | 683 | 537 | 779 | 7038 | 452 | 36 |
| 475 Ward | 213 | 511 | 682 | 537 | 659 | 682 | 931 | 2533 | 127 | 7 |
| 495 Winkler | 46 | 981 | 1009 | 1009 | 1032 | 1009 | 1284 | 1348 | 45 | 27 |

Ten largest absolute errors (set A, interpolated):

| API | county | filed name | depth ft | elevation ft | datum | map ft | map status | error ft | conflicting filings | dataset |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4238942029 | 389 Reeves | FIRST BONE SPRING_SAND | 892 | 2615 | GL | -5315 | interpolated | -7038 | no | completions |
| 4238941463 | 389 Reeves | 1ST BONE SPRING SANDSTONE | 7234.2 | 8801 | GL | -3724 | interpolated | -5291 | no | completions |
| 4230136287 | 301 Loving | 1ST BONE SPRING | 4668 | 3062 | GL | -6128 | interpolated | -4522 | no | completions |
| 4210934485 | 109 Culberson | 1ST BONE SPRING | 6673 | 337 | GL | -2843 | interpolated | 3493 | no | completions |
| 4210934427 | 109 Culberson | 1ST BONE SPRING | 6760 | 353 | GL | -3072 | interpolated | 3335 | no | completions |
| 4230135854 | 301 Loving | 1ST BONE SPRING | 10034 | 7013 | GR | -6057 | interpolated | -3036 | no | completions |
| 4230136844 | 301 Loving | 1ST BONE SPRING | 9080 | 1025 | GR | -5502 | interpolated | 2553 | no | completions |
| 4247535623 | 475 Ward | 1ST BONE SPRING | 10958 | 2624 | GL | -5801 | interpolated | 2533 | no | wellbore |
| 4230136905 | 301 Loving | 1 BS | 8337 | 1 | GL | -5822 | interpolated | 2514 | yes | completions |
| 4238940910 | 389 Reeves | 1ST BONE SPRING | 7707 | 1500 | GR | -3945 | interpolated | 2262 | no | completions |

Excluded: A: no filed elevation 19; B: no filed elevation 14; C: no filed elevation 11; B: no spud date 129; C: outside the map 18; marked not encountered 11; A: outside the map 8; B: outside the map 4; depth zero or missing 11.

### Second Bone Spring — Delaware Basin (`eia-delaware-secondbonespring-structure`, published 2019-03-25, contour interval 500 ft)

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Set A, interpolated | 3167 | 224 | 194 | 283 | 1520 | 206 | 505 | 79946 | 330 | 30 |
| Set A, extrapolated | 568 | 94 | 114 | 286 | 919 | 184 | 516 | 19905 | 63 | 10 |
| Set B, interpolated | 2927 | 225 | 185 | 284 | 1578 | 197 | 507 | 79946 | 308 | 28 |
| Set B, extrapolated | 527 | 92 | 106 | 282 | 942 | 179 | 513 | 19905 | 55 | 9 |
| Set C, interpolated | 438 | 310 | 348 | 409 | 629 | 354 | 596 | 8664 | 106 | 11 |
| Set C, extrapolated | 104 | 224 | 224 | 307 | 382 | 250 | 662 | 1319 | 16 | 1 |

Set A interpolated, wells with conflicting filings: 59. Screened (5 MAD): 34 removed; n 3133, median bias 194, P50 201, P90 491, MAE 236. Declustered (1-km cells): n 855, median bias 205, P50 214, P90 479. Bootstrap 95%: median abs 193–220, median bias 179 to 209.

Set A, interpolated, by datum class, name match, dataset and profile:

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| datum ground | 3147 | 224 | 194 | 283 | 1524 | 205 | 504 | 79946 | 326 | 30 |
| datum rig | 20 | 278 | 227 | 304 | 380 | 227 | 711 | 766 | 4 | 0 |
| datum code GL | 2379 | 217 | 158 | 286 | 1741 | 171 | 511 | 79946 | 264 | 24 |
| datum code GR | 768 | 246 | 263 | 271 | 362 | 263 | 465 | 3737 | 62 | 6 |
| datum code RKB | 16 | 320 | 227 | 329 | 407 | 227 | 720 | 766 | 4 | 0 |
| datum code KB | 3 | 201 | 226 | 217 | 266 | 226 | 401 | 401 | 0 | 0 |
| datum code DF | 1 | -170 | -170 | 170 | 170 | 170 | 170 | 170 | 0 | 0 |
| name exact | 2952 | 234 | 210 | 293 | 1573 | 221 | 510 | 79946 | 323 | 30 |
| name interpretive | 215 | 92 | 31 | 139 | 196 | 86 | 347 | 821 | 7 | 0 |
| dataset completions | 3036 | 224 | 186 | 283 | 1551 | 200 | 506 | 79946 | 319 | 29 |
| dataset wellbore | 131 | 230 | 257 | 276 | 330 | 261 | 459 | 1203 | 11 | 1 |
| profile horizontal | 3024 | 223 | 185 | 282 | 1553 | 198 | 504 | 79946 | 312 | 29 |
| profile unknown | 104 | 248 | 261 | 288 | 342 | 266 | 461 | 1203 | 9 | 1 |
| profile vertical | 39 | 268 | 337 | 334 | 383 | 338 | 588 | 681 | 9 | 0 |

Set A, interpolated, by county (n ≥ 10):

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 109 Culberson | 337 | 264 | 252 | 283 | 386 | 254 | 449 | 3342 | 16 | 2 |
| 301 Loving | 1195 | 130 | 49 | 188 | 315 | 107 | 413 | 3737 | 79 | 10 |
| 371 Pecos | 42 | 327 | 314 | 341 | 456 | 314 | 802 | 933 | 10 | 0 |
| 389 Reeves | 1339 | 282 | 266 | 352 | 2301 | 274 | 522 | 79946 | 174 | 10 |
| 475 Ward | 194 | 241 | 295 | 310 | 367 | 300 | 503 | 1307 | 20 | 3 |
| 495 Winkler | 60 | 475 | 503 | 490 | 612 | 503 | 946 | 1196 | 31 | 5 |

Ten largest absolute errors (set A, interpolated):

| API | county | filed name | depth ft | elevation ft | datum | map ft | map status | error ft | conflicting filings | dataset |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4238941525 | 389 Reeves | 2ND BONE  SPRING | 88199 | 2852 | GL | -5401 | interpolated | 79946 | no | completions |
| 4238941325 | 389 Reeves | 2ND BONE SPRING SANDSTONE | 8842 | 25923 | GL | -5440 | interpolated | -22521 | no | completions |
| 4238941463 | 389 Reeves | 2ND BONE SPRING SANDSTONE | 8062.22 | 8801 | GL | -4540 | interpolated | -5279 | no | completions |
| 4230135854 | 301 Loving | 2ND BONE SPRING | 10466 | 7013 | GR | -7190 | interpolated | -3737 | no | completions |
| 4210934485 | 109 Culberson | 2ND BONE SPRING | 7201 | 337 | GL | -3522 | interpolated | 3342 | no | completions |
| 4210934427 | 109 Culberson | 2ND BONE SPRING | 7334 | 353 | GL | -3847 | interpolated | 3134 | no | completions |
| 4230136905 | 301 Loving | 2ND BS | 9776 | 1 | GL | -6790 | interpolated | 2985 | no | completions |
| 4238942245 | 389 Reeves | SECOND BONE SPRING SAND | 9483.73 | 604 | GL | -6454 | interpolated | 2425 | no | completions |
| 4230136844 | 301 Loving | 2ND BONE SPRING | 9647 | 1025 | GR | -6453 | interpolated | 2169 | no | completions |
| 4230131794 | 301 Loving | BONE SPRING 2 | 7594 | 2826 | GL | -6847 | interpolated | -2079 | no | completions |

Excluded: C: no filed elevation 19; A: no filed elevation 90; B: no filed elevation 74; depth zero or missing 83; marked not encountered 22; B: no spud date 122; C: outside the map 7; A: no location 2; B: no location 2.

### Third Bone Spring — Delaware Basin (`eia-delaware-thirdbonespring-structure`, published 2019-03-25, contour interval 500 ft)

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Set A, interpolated | 3194 | 339 | 387 | 436 | 925 | 403 | 813 | 28278 | 1356 | 81 |
| Set A, extrapolated | 531 | 228 | 209 | 400 | 531 | 320 | 813 | 2769 | 176 | 31 |
| Set B, interpolated | 2864 | 318 | 336 | 419 | 950 | 356 | 801 | 28278 | 1128 | 73 |
| Set B, extrapolated | 472 | 216 | 200 | 400 | 536 | 319 | 804 | 2769 | 156 | 30 |
| Set C, interpolated | 830 | 605 | 640 | 641 | 746 | 641 | 817 | 9644 | 694 | 21 |
| Set C, extrapolated | 145 | 579 | 586 | 606 | 666 | 586 | 981 | 1392 | 108 | 14 |

Set A interpolated, wells with conflicting filings: 109. Screened (5 MAD): 17 removed; n 3177, median bias 388, P50 401, P90 807, MAE 403. Declustered (1-km cells): n 962, median bias 399, P50 416, P90 801. Bootstrap 95%: median abs 377–427, median bias 350 to 413.

Set A, interpolated, by datum class, name match, dataset and profile:

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| datum ground | 3172 | 339 | 387 | 437 | 927 | 403 | 814 | 28278 | 1348 | 80 |
| datum rig | 22 | 294 | 157 | 406 | 508 | 339 | 791 | 1025 | 8 | 1 |
| datum code GL | 2425 | 304 | 334 | 419 | 1006 | 356 | 781 | 28278 | 948 | 67 |
| datum code GR | 747 | 454 | 548 | 494 | 607 | 550 | 846 | 3324 | 400 | 13 |
| datum code RKB | 18 | 251 | 138 | 339 | 439 | 175 | 789 | 791 | 5 | 0 |
| datum code KB | 3 | 799 | 794 | 799 | 820 | 794 | 1025 | 1025 | 3 | 1 |
| datum code DF | 1 | -435 | -435 | 435 | 435 | 435 | 435 | 435 | 0 | 0 |
| name exact | 3053 | 346 | 408 | 447 | 944 | 423 | 818 | 28278 | 1333 | 81 |
| name interpretive | 141 | 175 | 67 | 196 | 313 | 81 | 663 | 906 | 23 | 0 |
| dataset completions | 3053 | 326 | 361 | 426 | 934 | 385 | 799 | 28278 | 1243 | 78 |
| dataset wellbore | 141 | 615 | 703 | 652 | 708 | 712 | 908 | 1246 | 113 | 3 |
| profile horizontal | 3032 | 325 | 355 | 426 | 937 | 379 | 804 | 28278 | 1230 | 77 |
| profile unknown | 108 | 591 | 689 | 629 | 691 | 690 | 898 | 1246 | 83 | 3 |
| profile vertical | 53 | 592 | 628 | 606 | 630 | 628 | 723 | 1167 | 42 | 1 |
| profile directional | 1 | 622 | 622 | 622 | 622 | 622 | 622 | 622 | 1 | 0 |

Set A, interpolated, by county (n ≥ 10):

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 109 Culberson | 302 | 555 | 743 | 618 | 718 | 743 | 891 | 3024 | 217 | 6 |
| 301 Loving | 1070 | 203 | 89 | 328 | 818 | 111 | 761 | 19897 | 302 | 32 |
| 371 Pecos | 33 | 635 | 730 | 724 | 833 | 732 | 1261 | 1392 | 25 | 8 |
| 389 Reeves | 1282 | 365 | 462 | 474 | 1148 | 464 | 752 | 28278 | 581 | 20 |
| 475 Ward | 375 | 429 | 473 | 447 | 538 | 474 | 853 | 1050 | 176 | 9 |
| 495 Winkler | 132 | 357 | 244 | 427 | 563 | 259 | 813 | 2274 | 55 | 6 |

Ten largest absolute errors (set A, interpolated):

| API | county | filed name | depth ft | elevation ft | datum | map ft | map status | error ft | conflicting filings | dataset |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4238941832 | 389 Reeves | 3RD BONE SPRING | 8714 | 31878 | GL | -5114 | interpolated | -28278 | no | completions |
| 4238941325 | 389 Reeves | 3RD BONE SPRING SANDSTONE | 9414 | 25923 | GL | -6224 | interpolated | -22733 | no | completions |
| 4230135232 | 301 Loving | BONE SPRING 3 | 10647 | 22856 | GL | -7688 | interpolated | -19897 | no | completions |
| 4230137081 | 301 Loving | BONE SPRING 3 | 11444 | 12863 | GL | -7934 | interpolated | -9353 | no | completions |
| 4238941463 | 389 Reeves | 3RD BONE SPRING SANDSTONE | 8782.19 | 8801 | GL | -5317 | interpolated | -5336 | no | completions |
| 4230135854 | 301 Loving | 3RD BONE SPRING | 11625 | 7013 | GR | -7936 | interpolated | -3324 | no | completions |
| 4210934427 | 109 Culberson | 3RD BONE SPRING | 7929 | 353 | GL | -4552 | interpolated | 3024 | no | completions |
| 4210934485 | 109 Culberson | 3RD BONE SPRING | 7456 | 337 | GL | -4293 | interpolated | 2826 | no | completions |
| 4230131794 | 301 Loving | BONE SPRING 3 | 7992 | 2826 | GL | -7962 | interpolated | -2796 | no | completions |
| 4230131788 | 301 Loving | BONE SPRING 3 | 7898.51 | 2788 | GR | -7802 | interpolated | -2692 | no | completions |

Excluded: marked not encountered 27; A: no filed elevation 102; B: no filed elevation 75; depth zero or missing 257; C: no filed elevation 30; B: no spud date 137; A: no location 2; B: no location 2; C: outside the map 3; A: outside the map 10; B: outside the map 10.

### Delaware (Delaware Mountain Group) — Delaware Basin (`eia-delaware-delaware-mountain-group-structure`, published 2019-10-29, contour interval 200 ft)

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Set A, interpolated | 8591 | -14 | 44 | 177 | 3143 | 50 | 149 | 282823 | 331 | 251 |
| Set A, extrapolated | 1595 | -35 | 4 | 206 | 752 | 57 | 334 | 19011 | 95 | 57 |
| Set B, interpolated | 5400 | 16 | 46 | 140 | 836 | 51 | 141 | 28625 | 167 | 138 |
| Set B, extrapolated | 1056 | -3 | 13 | 173 | 516 | 55 | 265 | 4797 | 45 | 32 |
| Set C, interpolated | 7266 | 17 | 37 | 154 | 655 | 46 | 187 | 40945 | 423 | 297 |
| Set C, extrapolated | 1264 | -56 | -4 | 189 | 515 | 63 | 390 | 6949 | 80 | 37 |

Set A interpolated, wells with conflicting filings: 142. Screened (5 MAD): 726 removed; n 7865, median bias 44, P50 46, P90 106, MAE 53. Declustered (1-km cells): n 2369, median bias 40, P50 48, P90 173. Bootstrap 95%: median abs 49–51, median bias 43 to 45.

Set A, interpolated, by datum class, name match, dataset and profile:

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| datum ground | 8300 | -17 | 45 | 179 | 3197 | 51 | 151 | 282823 | 324 | 245 |
| datum rig | 273 | 76 | 13 | 109 | 444 | 28 | 111 | 4175 | 7 | 6 |
| datum unknown | 18 | 29 | 18 | 36 | 46 | 25 | 85 | 104 | 0 | 0 |
| datum code GL | 6057 | -41 | 44 | 200 | 3735 | 50 | 160 | 282823 | 250 | 186 |
| datum code GR | 2243 | 49 | 50 | 122 | 384 | 55 | 138 | 4414 | 74 | 59 |
| datum code RKB | 169 | 46 | 12 | 75 | 303 | 28 | 111 | 2819 | 2 | 2 |
| datum code KB | 95 | 144 | 22 | 169 | 632 | 32 | 168 | 4175 | 5 | 4 |
| datum code unknown | 18 | 29 | 18 | 36 | 46 | 25 | 85 | 104 | 0 | 0 |
| datum code DF | 9 | -95 | -14 | 101 | 189 | 18 | 492 | 492 | 0 | 0 |
| name exact | 8501 | -14 | 44 | 176 | 3159 | 50 | 148 | 282823 | 326 | 249 |
| name interpretive | 90 | 25 | 52 | 192 | 516 | 57 | 329 | 3745 | 5 | 2 |
| dataset completions | 6864 | -27 | 45 | 185 | 3500 | 51 | 148 | 282823 | 241 | 194 |
| dataset wellbore | 1727 | 39 | 39 | 143 | 682 | 45 | 157 | 23439 | 90 | 57 |
| profile horizontal | 6236 | 20 | 47 | 139 | 711 | 52 | 148 | 28625 | 203 | 161 |
| profile unknown | 1670 | 39 | 39 | 146 | 693 | 46 | 155 | 23439 | 89 | 57 |
| profile vertical | 581 | -532 | 31 | 690 | 11802 | 45 | 199 | 282823 | 39 | 33 |
| profile directional | 103 | 23 | 25 | 38 | 47 | 32 | 72 | 140 | 0 | 0 |
| profile sidetrack | 1 | 66 | 66 | 66 | 66 | 66 | 66 | 66 | 0 | 0 |

Set A, interpolated, by county (n ≥ 10):

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 109 Culberson | 1020 | 103 | 70 | 185 | 1334 | 72 | 152 | 28539 | 20 | 18 |
| 301 Loving | 2925 | 16 | 36 | 103 | 526 | 40 | 112 | 19902 | 72 | 59 |
| 371 Pecos | 163 | 114 | 74 | 167 | 359 | 102 | 248 | 2819 | 6 | 4 |
| 389 Reeves | 3487 | -76 | 47 | 238 | 4849 | 52 | 147 | 282823 | 167 | 137 |
| 475 Ward | 808 | -5 | 38 | 145 | 418 | 50 | 229 | 3815 | 46 | 19 |
| 495 Winkler | 188 | -102 | 39 | 288 | 700 | 76 | 652 | 2660 | 20 | 14 |

Ten largest absolute errors (set A, interpolated):

| API | county | filed name | depth ft | elevation ft | datum | map ft | map status | error ft | conflicting filings | dataset |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4238938558 | 389 Reeves | DELAWARE | 2550 | 285508 | GL | 135 | interpolated | -282823 | no | completions |
| 4238941832 | 389 Reeves | BELL CANYON | 2809 | 31878 | GL | 444 | interpolated | -28625 | no | completions |
| 4210933818 | 109 Culberson | DELAWARE | 2402 | 31822 | GL | 881 | interpolated | -28539 | no | completions |
| 4210933234 | 109 Culberson | DELAWARE | 25999 | 2970 | GL | 410 | interpolated | 23439 | yes | wellbore |
| 4238938694 | 389 Reeves | DELAWARE | 4660 | 26003 | GL | -2026 | interpolated | -23369 | no | completions |
| 4230135232 | 301 Loving | DELAWARE | 4978 | 22856 | GL | -2024 | interpolated | -19902 | no | completions |
| 4210934412 | 109 Culberson | DELAWARE | 20239 | 3370 | GL | 1461 | interpolated | 18330 | no | completions |
| 4230137081 | 301 Loving | DELAWARE | 5109 | 12863 | GL | -2133 | interpolated | -9887 | no | completions |
| 4238941463 | 389 Reeves | BELL CANYON | 2677.7 | 8801 | GL | 431 | interpolated | -5692 | no | completions |
| 4238940500 | 389 Reeves | DELAWARE | 52.5 | 2789 | GL | -2290 | interpolated | -5027 | yes | completions |

Excluded: A: outside the map 38; C: outside the map 27; depth zero or missing 19268; A: no filed elevation 307; C: no filed elevation 293; marked not encountered 127; B: no filed elevation 187; B: no spud date 1861; C: no location 2; A: no location 2; B: no location 2; B: outside the map 18.

### Wolfcamp (top of formation) — Permian Basin (all sub-basins) (`eia-permian-wolfcamp-structure-2017`, published 2017-12-19, contour interval 400 ft)

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Set A, interpolated | 22920 | 62 | 31 | 183 | 1426 | 54 | 339 | 130126 | 1548 | 601 |
| Set A, extrapolated | 4714 | -16 | -35 | 243 | 1420 | 119 | 527 | 89443 | 521 | 131 |
| Set B, interpolated | 13206 | 62 | 29 | 179 | 1703 | 50 | 296 | 130126 | 764 | 287 |
| Set B, extrapolated | 2759 | -28 | -45 | 246 | 1813 | 116 | 505 | 89443 | 279 | 66 |
| Set C, interpolated | 28727 | 95 | 32 | 214 | 1140 | 74 | 516 | 84581 | 2954 | 1189 |
| Set C, extrapolated | 8805 | 11 | -33 | 294 | 811 | 137 | 710 | 50076 | 1579 | 514 |

Set A interpolated, wells with conflicting filings: 546. Screened (5 MAD): 2915 removed; n 20005, median bias 27, P50 45, P90 155, MAE 64. Declustered (1-km cells): n 7536, median bias 30, P50 58, P90 367. Bootstrap 95%: median abs 53–55, median bias 30 to 32.

Set A, interpolated, by datum class, name match, dataset and profile:

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| datum ground | 20430 | 66 | 35 | 189 | 1493 | 57 | 356 | 130126 | 1443 | 545 |
| datum rig | 2426 | 30 | -4 | 135 | 673 | 34 | 187 | 24414 | 105 | 56 |
| datum unknown | 64 | 92 | 79 | 118 | 159 | 91 | 291 | 478 | 0 | 0 |
| datum code GL | 14818 | 73 | 35 | 199 | 1712 | 58 | 375 | 130126 | 1090 | 383 |
| datum code GR | 5612 | 48 | 35 | 160 | 606 | 55 | 314 | 25049 | 353 | 162 |
| datum code RKB | 1987 | 31 | -4 | 126 | 691 | 32 | 166 | 24414 | 69 | 39 |
| datum code KB | 384 | 55 | 2 | 146 | 592 | 31 | 288 | 7664 | 25 | 8 |
| datum code unknown | 64 | 92 | 79 | 118 | 159 | 91 | 291 | 478 | 0 | 0 |
| datum code DF | 48 | -169 | -101 | 418 | 597 | 214 | 1253 | 1346 | 11 | 9 |
| datum code RT | 7 | -21 | -19 | 53 | 71 | 31 | 138 | 138 | 0 | 0 |
| name exact | 22650 | 60 | 31 | 179 | 1432 | 53 | 328 | 130126 | 1465 | 555 |
| name interpretive | 270 | 273 | 151 | 469 | 784 | 213 | 1303 | 6274 | 83 | 46 |
| dataset completions | 15408 | 62 | 30 | 188 | 1711 | 53 | 318 | 130126 | 950 | 355 |
| dataset wellbore | 7512 | 64 | 34 | 171 | 446 | 57 | 387 | 10965 | 598 | 246 |
| profile horizontal | 13710 | 61 | 30 | 180 | 1696 | 50 | 294 | 130126 | 774 | 287 |
| profile unknown | 7223 | 64 | 34 | 166 | 410 | 57 | 380 | 7805 | 558 | 228 |
| profile vertical | 1911 | 72 | 26 | 263 | 1764 | 90 | 540 | 73154 | 208 | 81 |
| profile directional | 72 | -56 | 7 | 205 | 344 | 103 | 484 | 1285 | 6 | 3 |
| profile sidetrack | 4 | -763 | -1347 | 763 | 972 | 318 | 1364 | 1364 | 2 | 2 |

Set A, interpolated, by county (n ≥ 10):

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 103 Crane | 288 | -86 | -81 | 190 | 296 | 152 | 393 | 2973 | 14 | 2 |
| 105 Crockett | 244 | 132 | 58 | 212 | 352 | 78 | 710 | 1581 | 33 | 6 |
| 109 Culberson | 1026 | 28 | 32 | 145 | 481 | 47 | 193 | 4894 | 51 | 33 |
| 115 Dawson | 72 | 31 | 26 | 120 | 241 | 48 | 200 | 1253 | 3 | 1 |
| 135 Ector | 217 | -121 | 31 | 320 | 569 | 154 | 852 | 4508 | 40 | 16 |
| 165 Gaines | 35 | -115 | -21 | 325 | 542 | 127 | 1255 | 1296 | 6 | 6 |
| 173 Glasscock | 1282 | 51 | 28 | 169 | 815 | 38 | 304 | 24414 | 82 | 38 |
| 227 Howard | 1942 | 36 | 6 | 146 | 1684 | 52 | 209 | 73154 | 65 | 31 |
| 235 Irion | 1194 | 58 | 26 | 116 | 243 | 42 | 305 | 1915 | 73 | 10 |
| 301 Loving | 2277 | -45 | 10 | 152 | 872 | 41 | 206 | 22281 | 121 | 47 |
| 317 Martin | 2761 | 1 | 23 | 102 | 622 | 40 | 139 | 25608 | 62 | 26 |
| 329 Midland | 2042 | 48 | 36 | 135 | 723 | 51 | 271 | 25049 | 61 | 14 |
| 371 Pecos | 241 | 584 | 327 | 729 | 1225 | 397 | 1688 | 6843 | 99 | 60 |
| 383 Reagan | 1372 | 102 | 34 | 172 | 745 | 48 | 343 | 23856 | 103 | 39 |
| 389 Reeves | 4046 | 139 | 52 | 262 | 2613 | 69 | 478 | 130126 | 384 | 153 |
| 413 Schleicher | 32 | 239 | 66 | 364 | 556 | 155 | 883 | 2019 | 9 | 1 |
| 431 Sterling | 365 | 196 | 41 | 242 | 493 | 56 | 1216 | 2376 | 53 | 41 |
| 445 Terry | 36 | -786 | -515 | 787 | 911 | 482 | 1348 | 1364 | 18 | 16 |
| 451 Tom Green | 217 | 27 | 34 | 73 | 126 | 43 | 131 | 689 | 4 | 0 |
| 461 Upton | 1737 | 123 | 35 | 206 | 1957 | 60 | 428 | 80069 | 151 | 26 |
| 475 Ward | 571 | 132 | 66 | 245 | 492 | 108 | 520 | 4513 | 62 | 23 |
| 495 Winkler | 188 | 22 | 71 | 342 | 958 | 166 | 558 | 10734 | 26 | 6 |
| 501 Yoakum | 28 | -4 | 63 | 266 | 392 | 170 | 782 | 1122 | 4 | 1 |
| 003 Andrews | 484 | 36 | 55 | 184 | 447 | 123 | 337 | 7664 | 18 | 5 |
| 033 Borden | 213 | 43 | 43 | 92 | 130 | 59 | 195 | 594 | 2 | 0 |

Ten largest absolute errors (set A, interpolated):

| API | county | filed name | depth ft | elevation ft | datum | map ft | map status | error ft | conflicting filings | dataset |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4238939277 | 389 Reeves | WOLFCAMP | 140453 | 2868 | GL | -7459 | interpolated | 130126 | yes | completions |
| 4238941648 | 389 Reeves | WOLFCAMP | 98290 | 2893 | GL | -6969 | interpolated | 88428 | no | completions |
| 4246140951 | 461 Upton | WOLFCAMP | 88651 | 2751 | GL | -5831 | interpolated | 80069 | yes | completions |
| 4222737855 | 227 Howard | WOLFCAMP | 81250 | 2547 | GL | -5549 | interpolated | 73154 | no | completions |
| 4238941832 | 389 Reeves | WOLFCAMP | 9285 | 31878 | GL | -6112 | interpolated | -28705 | no | completions |
| 4238937563 | 389 Reeves | WOLFCAMP | 10148 | 28887 | GL | -7251 | interpolated | -25990 | no | completions |
| 4231743924 | 317 Martin | WOLFCAMP | 5870 | 25611 | GL | -5867 | interpolated | -25608 | yes | completions |
| 4232943962 | 329 Midland | WOLFCAMP | 9186 | 27896 | GR | -6339 | interpolated | -25049 | no | completions |
| 4217338892 | 173 Glasscock | WOLFCAMP | 8305 | 27100 | RKB | -5619 | interpolated | -24414 | no | completions |
| 4238338443 | 383 Reagan | WOLFCAMP | 7571 | 26680 | GR | -4747 | interpolated | -23856 | no | completions |

Excluded: depth zero or missing 21233; marked not encountered 464; A: no filed elevation 1031; B: no filed elevation 331; C: no filed elevation 419; B: no spud date 9226; A: outside the map 1790; B: outside the map 518; C: outside the map 3414; base pick 7; C: no location 3; A: no location 3; B: no location 3.

### Secondary: isopachs (set A, interpolated, both tops exact in one filing)

| | n | mean bias | median bias | MAE | RMSE | P50 abs | P90 abs | max abs | >500 ft | >1,000 ft |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| eia-midland-wolfcamp-a-isopach-2020 | 70 | 109 | 67 | 119 | 170 | 69 | 291 | 568 | 1 | 0 |
| eia-midland-wolfcamp-b-isopach-2020 | 75 | 212 | 213 | 251 | 328 | 213 | 460 | 947 | 7 | 0 |
| eia-midland-spraberry-middle-isopach | 124 | -171 | -72 | 192 | 265 | 78 | 430 | 810 | 5 | 0 |
| eia-midland-spraberry-upper-isopach | 68 | -255 | -304 | 265 | 311 | 298 | 488 | 550 | 5 | 0 |
| eia-delaware-wolfcamp-a-isopach | 46 | 109 | 130 | 148 | 162 | 134 | 250 | 359 | 0 | 0 |
| eia-delaware-bonespring_avalon-isopach | 172 | -388 | -405 | 388 | 431 | 405 | 586 | 886 | 29 | 0 |
| eia-delaware-secondbonespring-isopach | 2066 | -67 | -78 | 264 | 1785 | 171 | 469 | 79955 | 162 | 12 |
| eia-delaware-firstbonespring-isopach | 1472 | 226 | 225 | 277 | 394 | 242 | 582 | 7612 | 221 | 2 |
| eia-midland-wolfcamp-c-isopach-2020 | 41 | -232 | -312 | 269 | 296 | 315 | 408 | 482 | 0 | 0 |
