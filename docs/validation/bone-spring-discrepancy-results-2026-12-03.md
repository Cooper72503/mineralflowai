# Bone Spring layers against filed tops: what causes the offset (results, 3 December 2026)

Protocol: `docs/validation/bone-spring-discrepancy-protocol-2026-12-03.md`, committed in d543940
(2026-12-03 12:30 CST) with the name survey, before the scoring script was written or run. The script
(`frontend/scripts/investigate-bone-spring.ts`) was run once; scored at 2026-12-04T04:35:07Z (22:35 CST on
3 December). Nothing in the protocol or the scoring was changed after the run.

Machine-readable numbers: `docs/validation/bone-spring-discrepancy-results-2026-12-03.json`. It holds aggregates
only: the ten largest errors are listed below and were removed from the JSON, and its class-name lists were cut to
the ten most frequent names. Both are presentation edits made after the run; no number was recomputed.

## What was run

- **Store** (read-only): the TRRC bulk store, built 2026-12-01T09:25Z (W-2/G-1 packets 2020-08-31 → 2026-11-29;
  Full Wellbore to 2026-11-24). No request was sent to TRRC's public query apps.
- **Bone Spring population**: every well in the nine counties whose extent meets the bounding box of EIA's Bone
  Spring zip: Andrews (003), Culberson (109), Gaines (165), Jeff Davis (243), Loving (301), Pecos (371), Reeves
  (389), Ward (475) and Winkler (495).
- **Reference layers (T3b)**: Delaware Wolfcamp A and Delaware Mountain Group, scored over every county within
  0.2° of each layer (14 counties in all), as on 2 December. The exact-name rule gives n 164 for Delaware Wolfcamp
  A and 8,503 for the Delaware Mountain Group. On 2 December the exact-name subsets were 145 and 8,501; there,
  a filing's exact name was preferred to an interpretive one within the filing, before the filings were ranked.
- **Error** = EIA map value − filed subsea (filed elevation − filed depth), ft. Positive: the map is shallower
  than the filing.
- **Sets**: A = filings dated after the layers' publication (2019-03-25); "all" = every filing.
  `interpolated` is the primary population; `extrapolated` is reported apart. No map or filing was corrected;
  nothing was dropped except the exclusions the protocol lists.

## Headline

**The three EIA Bone Spring surfaces agree with the tops operators file as the cycle's carbonate (lime) member.
They are 387–647 ft shallower than tops filed as the cycle's sand.** The 2 December offsets come mainly from
which member the filed top marks.

Median error by class of filed name (set "all", interpolated; set A in brackets):

| Cycle | Carbonate class | Sand class | Unqualified ("2ND BONE SPRING") | Shale class | Within-well carbonate → sand thickness |
| --- | --- | --- | --- | --- | --- |
| First Bone Spring | **+36 ft**, n 72 [+52, n 52] | +573, n 672 [+566, n 635] | +545, n 1,484 [+526, n 1,244] | +717, n 25 | 799 ft, n 38 |
| Second Bone Spring | **−13 ft**, n 137 [−19, n 123] | +387, n 737 [+384, n 696] | +167, n 2,666 [+138, n 2,353] | +32, n 152 | 206 ft, n 43 |
| Third Bone Spring | **+67 ft**, n 252 [+66, n 233] | +647, n 729 [+644, n 632] | +449, n 3,098 [+219, n 2,509] | +182, n 140 | 595 ft, n 135 |

- **Carbonate class.** Its median is within 67 ft of the map in every cycle, about one-eighth of EIA's 500-ft
  contour interval. Its P50 absolute error is 60–100 ft (set "all"), close to the 37–85 ft of the layers that
  agreed on 2 December.
- **Sand class.** It sits 387–647 ft below the map. This is consistent with EIA's own description: each mapped
  unit has "the sandstone members in the base of each interval" (EIA, July 2019, p. 17).
- **Unqualified names.** What a bare "2ND/3RD BONE SPRING" means depends on where it was filed:
  - **Loving County:** it agrees with the carbonate. Second Bone Spring +43 ft (n 1,060); Third +86 ft
    (n 1,018).
  - **Culberson, Pecos, Reeves, Ward and Winkler:** it lies between the carbonate and the sand, or near the sand.
    Second Bone Spring +200 to +318 ft; Third +240 to +735 ft.

  This is why Loving looked like an exception on 2 December. Loving's sand-class tops are offset like
  everyone else's: +597, +311 and +727 ft.

The registered verdicts follow. In two places they are narrower than the headline, and they are stated as
registered.

## Verdict per cause

| Cause | First Bone Spring | Second Bone Spring | Third Bone Spring |
| --- | --- | --- | --- |
| 1. Nomenclature: do unqualified names mean the sand? | **Supported** (E_U 545 vs E_S 573) | **Not supported**: unqualified is mixed (167, between −13 and 387) | **Not supported**: unqualified is mixed (449, between 67 and 647) |
| 2. Definition: is EIA's top the carbonate top? | **Not supported** under the registered rule: three conditions met, the thickness check failed | **Not supported** under the registered rule: three conditions met, the thickness check failed | **Supported**: all four conditions met |
| 3a. Datum (ground vs rig) | Inconclusive (rig n 17) | Inconclusive (rig n 24) | **Not supported** (ground − rig 98 ft < 100, n 3,649 / 36) |
| 3b. MD vs TVD | **Not supported** | **Not supported** | **Supported** by the second rule: in horizontal wells, MD = TVD rows are 231 ft more positive than MD > TVD rows. It is not the main cause; see T2 |
| 4. Spatial interpolation | **Not the cause**: systematic in 100% of blocks; lowest-gradient tercile +655 ft | **Not the cause**: systematic in 84% of blocks; lowest tercile +200 ft | **Not the cause**: systematic in 87% of blocks; lowest tercile +555 ft |
| 5. Source-map limitation (internal consistency) | Consistent: P90 145 ft ≤ 250 | Consistent: P90 144 ft | Consistent: P90 146 ft |
| Loving County (T4c) | Sand class +597 ft (n 180) → class mix | Sand class +311 ft (n 178) → class mix | Sand class +727 ft (n 144) → class mix |

### T1. Nomenclature and stratigraphic definition

**H-definition** needed four conditions, decided on set "all":

1. |E_C| ≤ 100;
2. E_S ≥ 150;
3. E_S − E_C ≥ 150;
4. |(E_S − E_C) − median t_k| ≤ 100.

Conditions 1–3 hold in every cycle. Condition 4 decided the verdicts:

- **First Bone Spring.** E_S − E_C = 537 ft against a within-well thickness of 799 ft (n 38; P10 386, P90 850);
  difference 262 ft. Not supported.
- **Second Bone Spring.** 400 ft against 206 ft (n 43; P10 127, P90 397); difference 194 ft. Not supported.
- **Third Bone Spring.** 580 ft against 595 ft (n 135; P10 467, P90 814); difference 15 ft. Supported.

So for the First and Second Bone Spring, the across-well gap between the carbonate and sand classes does not
equal the carbonate-to-sand thickness in the few filings that name both. Two readings fit and neither was tested:

- those 38 and 43 filings place the carbonate top differently from the 72 and 137 carbonate-class filings
  overall;
- EIA's surface lies between the operators' carbonate and sand tops by a varying amount.

What the data do establish for both cycles: the carbonate class agrees with the map (+36, −13 ft) and the sand
class does not (+573, +387 ft).

**H-nomenclature** ("unqualified names denote the sand") holds only for the First Bone Spring: |545 − 573| = 28
≤ 75 ft and |545 − 36| = 509 ≥ 150. For the Second and Third, the unqualified class is a mixture. Its make-up
differs by county (table under T4c).

**Avalon base against the First Bone Spring layer** (descriptive). Names with AVALON and BASE/LOWER/LWR sit
+223 ft below the map (n 82; set A +175, n 53). EIA places the Avalon within the First Bone Spring carbonate, so
a base-of-Avalon pick deeper than EIA's First Bone Spring top is what EIA's column implies.

**Shale class.** Second Bone Spring shale-named tops agree with the map (+32 ft, n 152). Third Bone Spring
shale-named tops sit between (+182, n 140). No rule was registered for the shale class; it is reported only.

### T2. Depth reference

- **Datum.** Ground-datum filings make up 98.8–99.2% of every cycle. Their medians (+554, +244, +516 ft) equal
  the overall medians, so the datum cannot produce a population-wide offset. A rig height is at most about 35 ft.
  The registered test is inconclusive for the First and Second Bone Spring: only 17 and 24 rig-datum filings.
  For the Third Bone Spring it is not supported: ground − rig = 98 ft with n 36.
- **MD vs TVD.** The rule was triggered for the Third Bone Spring only. In horizontal wells:
  - rows with MD = TVD (±10 ft) have median +557 ft (n 329);
  - rows with MD > TVD + 10 have median +326 ft (n 2,496).

  It cannot be the main cause:
  - it concerns 12% of horizontal packet rows (329 of 2,843);
  - vertical wells, where MD equals TVD by construction, show the largest Third Bone Spring offset
    (+628 ft, n 59), against +386 ft for horizontals;
  - the MD > TVD rows are still offset by +326 ft.

  The registered rule cannot separate two readings of the MD = TVD rows:
  - an MD entered in the TVD field;
  - a top picked in the vertical section of a well drilled to a deeper target.
- **Filed formation TVD deeper than the packet's total TVD**: 7, 19 and 33 picks.
- **Full Wellbore rows** (set "all") are more offset than packet rows: +623 against +543, +327 against +208, and
  +644 against +388 ft.

### T3. Spatial interpolation

- **(a) Block medians** (6-mile blocks with ≥ 5 wells, sand + unqualified, set "all"). Blocks above +50 ft:
  First 86 of 86 (100%), Second 84% of 93, Third 87% of 89. Blocks below −50 ft: 0%, 4% and 4%. IQR of block
  medians: 485–697, 122–371 and 129–669 ft. All three are systematic by the registered rule.
- **(b) Dispersion about the median**, P50 |e − median|:
  - First Bone Spring 130 ft, Second 188 ft, Third 266 ft;
  - reference layers: Delaware Wolfcamp A 103 ft (n 164), Delaware Mountain Group 29 ft (n 8,503).

  The protocol did not say which reference to use, so both are given:
  - **against the larger (103 ft, ×1.5 = 154 ft; the script's choice):** First within; Second and Third above;
  - **against the smaller (29 ft, ×1.5 = 44 ft):** all three above.

  The sand + unqualified population mixes classes in the Second and Third cycles. Within the sand class alone
  the dispersion is 111, 98 and 113 ft (T1 tables).
- **(c) Map gradient.** Median error by gradient tercile, low → high:
  - First: +655, +568, +483 ft;
  - Second: +200, +231, +264 ft;
  - Third: +555, +527, +454 ft.

  Every lowest tercile is ≥ 150 ft, so steep-slope interpolation is not the cause. The offset is largest where
  the map is flattest for the First and Third cycles.
- **(d) Map status.** Extrapolated medians are smaller than interpolated ones: +516 against +554, +138 against
  +244, and +359 against +516 ft.

### T4. Source-map limitations

- **(a) Internal consistency.** At the scored wells, EIA's structure(k) − structure(next) − isopach(k) has a
  median of −1, +3 and +4 ft. Its P90 |·| is 145, 144 and 146 ft, within half a contour interval (250 ft). The
  next layer down is the Second Bone Spring, the Third Bone Spring and the Delaware Wolfcamp A respectively.
  The structure grids and isopachs are mutually consistent; the offset is not an artefact of one grid.
- **(b) Control density.** EIA states 650, 720 and 1,050 control wells. Over each layer's map polygon (28,968,
  29,481 and 30,672 km²) that is an average spacing of 6.7, 6.4 and 5.4 km (4.1, 4.0 and 3.4 mi). The layer data
  carry no separate published extent for these three layers, so the polygon is the contours' data hull.
- **(c) Loving County.** In every cycle, the sand class is offset in Loving as elsewhere (+597, +311 and +727 ft;
  n 180, 178 and 144). By the registered rule, the small 2 December biases in Loving (Second Bone Spring 49 ft,
  Third 89 ft) came from the class mix of Loving's filings. Loving's bare Second and Third Bone Spring names
  agree with the carbonate (+43 and +86 ft). Its bare First Bone Spring names do not (+595 ft, n 456), and
  Loving was not an exception for the First Bone Spring on 2 December. The rule's wording is met there too, but
  there was no Loving anomaly to explain.

The limitation of the source maps that matters is definitional. The layer names ("First/Second/Third Bone
Spring") do not say that the mapped top is the top of the carbonate member. Only EIA's report text says so. On
that point the published grids are internally sound.

## What this means

- **The maps are not wrong. A comparison with an unqualified or sand-named filed top is.**
  - A filed Bone Spring top named as the carbonate or lime can be compared with these surfaces directly.
  - A sand-named top should be expected to lie 387–647 ft deeper, by cycle and county (tables below).
  - An unqualified top is ambiguous. In Loving County it behaves like a carbonate top. In the other counties it
    lies between the two, or near the sand.
- **The First and Second Bone Spring definition was not confirmed.** The registered test was not passed, so the
  "carbonate top" reading is stated as agreement of the carbonate class with the map. It is not a confirmed
  definition. Deciding test, unchanged from 2 December: log-pick the carbonate and sand tops in a few dozen wells
  inside and outside Loving County and compare.
- **The 2 December name matching treats sand-named tops as exact matches for these layers**
  (`frontend/lib/geology/regional/sources.ts`). This investigation shows sand-named tops are not the mapped
  surface. Under the protocol, that list is not changed automatically. The Brain's readings now carry the
  class bias beside the map value instead (below).

## Outliers

The ten largest errors per cycle (sand + unqualified, set A, interpolated) are listed in the tables below. None
was removed from any statistic. Most are filing errors visible in the values:

- **Elevation errors.**
  - Five filed elevations exceed the highest point in Texas (8,751 ft): 31,878, 25,923, 22,856, 12,863 and
    8,801 ft. The last equals the same row's filed MD.
  - A Loving well filed at 7,013 ft puts each of its Bone Spring tops 3,000–3,700 ft above the map.
  - Elevations of 1, 337 and 353 ft put the wells' tops 2,500–3,500 ft below the map.
- **Depth typos:** 88,199 ft; a TVD of 892 ft against an MD of 8,939 ft.
- **TVD columns that are not TVDs.** In two Loving wells the filed MD matches the map-implied depth and the
  "TVD" does not:
  - 4230131794: MD 10,848 ft against a map depth of 10,788 ft; TVD 7,992 ft;
  - 4230131788: MD 10,716.51 ft against 10,590 ft; TVD 7,898.51 ft.

## Exclusions

- **Rows:** depth zero or missing 352; marked not encountered 61; base picks 51.
- **Picks** (counted once per cycle, class group and set, so a sand pick also counts in the sand + unqualified
  group):
  - no filed elevation: set A 463, set "all" 530;
  - outside the map: 32 and 68;
  - no location: 8 and 8.

## Classification notes (fixed rules, applied as registered)

A few names fall in the unqualified class because the fixed token lists miss a spelling. Examples: "FIRST BONE
SPRING UPPPER" (4 rows), "FIRST BONE SPRING LIMENESTONE" (2), "1ST BONE SPRING SANDS" (2), and marker codes
such as BSPG_3_MRK1. They are a small share of the 1,484–3,098 unqualified picks per cycle. They were not
reclassified.

## How MineralFlow uses this

The published surfaces are unchanged.

- **`regional_geology` and `regional_cross_section`** keep EIA's value as the value. Beside it they state:
  - the measured error (P50/P90, median bias, n) for the layer and county, from the 2 December run;
  - for the three Bone Spring layers, the median bias by class of filed name, from this document.

  The data are in `frontend/lib/geology/regional/data/measured-error.json`; the reading is
  `frontend/lib/geology/regional/measured-error.ts`.
- **`formation_profile`** surfaces carry their cross-validated P50/P90, the median signed error and n.
- No filed top is reclassified automatically.

## Limitations

- **Classes rest on what operators typed.** A carbonate-named top is the operator's pick, not a log pick checked
  here.
- **Few wells name both members.** Within-well thicknesses rest on 38, 43 and 135 filings.
- **Counties.** Outside Culberson, Loving, Reeves and Ward, county cells are small (n 10–42).
- **EIA's picks are proprietary.** They come from Enverus log interpretations, so the map's control cannot be
  checked against the filings directly.

## Full tables (generated by the script, unchanged)

### First Bone Spring (`eia-delaware-firstbonespring-structure`)

T1, by name class:

| | n | median bias | mean bias | P50 abs | P90 abs | P50 abs dev. from median |
| --- | --- | --- | --- | --- | --- | --- |
| all, carbonate | 72 | 36 | 33 | 85 | 507 | 78 |
| all, sand | 672 | 573 | 608 | 575 | 1003 | 111 |
| all, unqualified | 1484 | 545 | 532 | 547 | 887 | 143 |
| all, shale | 25 | 717 | 746 | 717 | 1037 | 57 |
| all, sand+unqualified | 2094 | 554 | 556 | 556 | 931 | 130 |
| all, other | 59 | 496 | 558 | 496 | 855 | 92 |
| all, avalonBase | 82 | 223 | 269 | 223 | 562 | 113 |
| A, carbonate | 52 | 52 | 77 | 74 | 507 | 67 |
| A, sand | 635 | 566 | 599 | 567 | 999 | 108 |
| A, unqualified | 1244 | 526 | 521 | 529 | 887 | 128 |
| A, shale | 24 | 717 | 788 | 717 | 1037 | 45 |
| A, sand+unqualified | 1818 | 537 | 547 | 539 | 956 | 123 |
| A, other | 56 | 496 | 560 | 496 | 779 | 87 |
| A, avalonBase | 53 | 175 | 180 | 175 | 300 | 88 |
| all extrapolated, carbonate | 12 | 46 | 4 | 349 | 481 | 303 |
| all extrapolated, sand | 119 | 549 | 415 | 555 | 1119 | 167 |
| all extrapolated, unqualified | 273 | 456 | 395 | 493 | 1052 | 338 |
| all extrapolated, sand+unqualified | 383 | 516 | 395 | 530 | 1091 | 300 |
| all extrapolated, other | 3 | 662 | 642 | 662 | 686 | 24 |
| all extrapolated, avalonBase | 2 | 488 | 528 | 488 | 567 | 0 |
| A extrapolated, carbonate | 11 | 54 | 38 | 349 | 481 | 297 |
| A extrapolated, sand | 117 | 549 | 399 | 555 | 1117 | 150 |
| A extrapolated, unqualified | 197 | 383 | 344 | 415 | 1054 | 342 |
| A extrapolated, sand+unqualified | 305 | 493 | 356 | 509 | 1091 | 348 |
| A extrapolated, other | 3 | 662 | 642 | 662 | 686 | 24 |

Within-well carbonate → sand thickness (same filing): set all n 38, median 799 ft (P10 386, P90 850); set A n 38, median 799 ft; filings with the sand at or above the carbonate: 1.
Definition test: E_C 36, E_S 573, E_U 545, E_S − E_C 537, thickness 799 → **not supported**. Nomenclature test (unqualified = sand) → **supported**.

T2, depth reference (sand + unqualified, interpolated):

| | n | median bias | mean bias | P50 abs | P90 abs | P50 abs dev. from median |
| --- | --- | --- | --- | --- | --- | --- |
| all, ground datum | 2076 | 554 | 556 | 556 | 937 | 129 |
| all, rig datum | 17 | 473 | 565 | 473 | 866 | 155 |
| all, vertical wells | 25 | 447 | 445 | 447 | 917 | 265 |
| all, horizontal wells | 1701 | 541 | 553 | 545 | 959 | 123 |
| all, horizontal, packet MD > TVD | 1477 | 538 | 552 | 540 | 969 | 124 |
| all, horizontal, packet MD = TVD | 186 | 555 | 557 | 568 | 878 | 108 |
| all, horizontal, packet MD < TVD (reported only) | 16 | 636 | 601 | 636 | 1135 | 311 |
| all, horizontal, packet no MD | 0 | | | | | |
| all, packets | 1701 | 543 | 552 | 546 | 962 | 126 |
| all, Full Wellbore | 393 | 623 | 571 | 624 | 902 | 166 |
| A, ground datum | 1805 | 537 | 547 | 539 | 958 | 122 |
| A, rig datum | 13 | 440 | 557 | 440 | 866 | 164 |
| A, vertical wells | 23 | 447 | 465 | 447 | 917 | 254 |
| A, horizontal wells | 1697 | 541 | 553 | 545 | 960 | 123 |
| A, horizontal, packet MD > TVD | 1476 | 538 | 552 | 540 | 969 | 124 |
| A, horizontal, packet MD = TVD | 186 | 555 | 557 | 568 | 878 | 108 |
| A, horizontal, packet MD < TVD (reported only) | 16 | 636 | 601 | 636 | 1135 | 311 |
| A, horizontal, packet no MD | 0 | | | | | |
| A, packets | 1700 | 543 | 552 | 546 | 962 | 125 |
| A, Full Wellbore | 118 | 476 | 475 | 478 | 766 | 69 |

Ground − rig (all): 81 ft → datum **inconclusive (n 2076/17)**. Horizontal − vertical (all): 94 ft; filed formation TVD deeper than the packet's total TVD: 7 picks → MD/TVD **not supported**.

T3, spatial interpolation (sand + unqualified, set all):

6-mile blocks with ≥ 5 wells: 86; share with median > +50 ft 1, < −50 ft 0; IQR of block medians [485,697] ft → **systematic (supported)**.
Dispersion about the median (P50 |e − median|): 130 ft → within 1.5 × the reference layers (103 ft): interpolation no worse than on layers that agree.

| | n | median bias | mean bias | P50 abs | P90 abs | P50 abs dev. from median |
| --- | --- | --- | --- | --- | --- | --- |
| gradient tercile 1 (10–66 ft/mi) | 696 | 655 | 601 | 661 | 1006 | 172 |
| gradient tercile 2 (66–92 ft/mi) | 696 | 568 | 573 | 568 | 823 | 110 |
| gradient tercile 3 (92–656 ft/mi) | 696 | 483 | 493 | 484 | 869 | 80 |
| interpolated | 2094 | 554 | 556 | 556 | 931 | 130 |
| extrapolated | 383 | 516 | 395 | 530 | 1091 | 300 |

Lowest-gradient tercile: **steep-slope interpolation is not the cause**.

T4: structure(k) − structure(next: `eia-delaware-secondbonespring-structure`) − isopach(k) at the scored wells: n 2094, median -1 ft, P50 |·| 30 ft, P90 |·| 145 ft → **consistent within half a contour interval**. Control: 650 wells over the map polygon of 28968 km² (data hull 28968 km²), average spacing 6.7 km (4.1 mi).
Loving County, sand class (all): {"sand":{"n":180,"medianBiasFt":597,"meanBiasFt":672,"p50AbsFt":597,"p90AbsFt":1066,"dispersionP50Ft":133},"verdict":"Loving's 2 December result came from the class mix of its filings"}.

By county × class (n ≥ 10):

| | n | median bias | mean bias | P50 abs | P90 abs | P50 abs dev. from median |
| --- | --- | --- | --- | --- | --- | --- |
| all, sand, 109 Culberson | 41 | 476 | 451 | 476 | 577 | 44 |
| all, sand, 301 Loving | 180 | 597 | 672 | 597 | 1066 | 133 |
| all, sand, 389 Reeves | 395 | 556 | 551 | 558 | 761 | 99 |
| all, sand, 475 Ward | 31 | 853 | 838 | 853 | 978 | 68 |
| all, sand, 495 Winkler | 21 | 1061 | 1055 | 1061 | 1189 | 107 |
| all, carbonate, 389 Reeves | 24 | 141 | 62 | 271 | 527 | 130 |
| all, carbonate, 475 Ward | 34 | 33 | 45 | 47 | 102 | 34 |
| all, unqualified, 109 Culberson | 225 | 438 | 455 | 438 | 514 | 38 |
| all, unqualified, 301 Loving | 456 | 595 | 574 | 597 | 884 | 87 |
| all, unqualified, 371 Pecos | 42 | 511 | 615 | 511 | 1235 | 370 |
| all, unqualified, 389 Reeves | 461 | 517 | 475 | 519 | 827 | 135 |
| all, unqualified, 475 Ward | 278 | 717 | 581 | 717 | 946 | 156 |
| all, unqualified, 495 Winkler | 22 | 909 | 900 | 909 | 1321 | 173 |
| all, shale, 109 Culberson | 12 | 695 | 725 | 695 | 741 | 22 |
| A, sand, 109 Culberson | 37 | 476 | 449 | 476 | 580 | 55 |
| A, sand, 301 Loving | 174 | 592 | 674 | 592 | 1071 | 133 |
| A, sand, 389 Reeves | 377 | 553 | 539 | 554 | 746 | 100 |
| A, sand, 475 Ward | 23 | 841 | 821 | 841 | 922 | 48 |
| A, sand, 495 Winkler | 21 | 1061 | 1055 | 1061 | 1189 | 107 |
| A, carbonate, 389 Reeves | 19 | 243 | 66 | 266 | 527 | 102 |
| A, carbonate, 475 Ward | 25 | 40 | 62 | 42 | 92 | 19 |
| A, unqualified, 109 Culberson | 208 | 438 | 456 | 438 | 514 | 38 |
| A, unqualified, 301 Loving | 417 | 591 | 567 | 594 | 887 | 87 |
| A, unqualified, 371 Pecos | 36 | 331 | 614 | 331 | 1241 | 277 |
| A, unqualified, 389 Reeves | 382 | 513 | 476 | 513 | 785 | 126 |
| A, unqualified, 475 Ward | 180 | 682 | 525 | 682 | 958 | 236 |
| A, unqualified, 495 Winkler | 21 | 925 | 899 | 925 | 1321 | 189 |
| A, shale, 109 Culberson | 12 | 695 | 725 | 695 | 741 | 22 |

Ten largest absolute errors (sand + unqualified, set A, interpolated):

| API | county | filed name | depth ft | MD ft | elevation ft | datum | map ft | error ft | dataset | profile |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4238942029 | 389 Reeves | FIRST BONE SPRING_SAND | 892 | 8939 | 2615 | GL | -5315 | -7038 | completions | horizontal |
| 4238941463 | 389 Reeves | 1ST BONE SPRING SANDSTONE | 7234.2 | 7253.25 | 8801 | GL | -3724 | -5291 | completions | horizontal |
| 4230136287 | 301 Loving | 1ST BONE SPRING | 4668 | 9777 | 3062 | GL | -6128 | -4522 | completions | horizontal |
| 4210934485 | 109 Culberson | 1ST BONE SPRING | 6673 | 6718 | 337 | GL | -2843 | 3493 | completions | horizontal |
| 4210934427 | 109 Culberson | 1ST BONE SPRING | 6760 | 6827 | 353 | GL | -3072 | 3335 | completions | horizontal |
| 4230135854 | 301 Loving | 1ST BONE SPRING | 10034 | 10053 | 7013 | GR | -6057 | -3036 | completions | horizontal |
| 4230136844 | 301 Loving | 1ST BONE SPRING | 9080 | 9130 | 1025 | GR | -5502 | 2553 | completions | horizontal |
| 4247535623 | 475 Ward | 1ST BONE SPRING | 10958 |  | 2624 | GL | -5801 | 2533 | wellbore | unknown |
| 4230136905 | 301 Loving | 1 BS | 8337 | 8400 | 1 | GL | -5822 | 2514 | completions | horizontal |
| 4238940910 | 389 Reeves | 1ST BONE SPRING | 7707 | 7769 | 1500 | GR | -3945 | 2262 | completions | horizontal |

### Second Bone Spring (`eia-delaware-secondbonespring-structure`)

T1, by name class:

| | n | median bias | mean bias | P50 abs | P90 abs | P50 abs dev. from median |
| --- | --- | --- | --- | --- | --- | --- |
| all, carbonate | 137 | -13 | 74 | 60 | 518 | 49 |
| all, sand | 737 | 387 | 345 | 387 | 562 | 98 |
| all, unqualified | 2666 | 167 | 220 | 183 | 506 | 174 |
| all, shale | 152 | 32 | 41 | 100 | 203 | 91 |
| all, sand+unqualified | 3330 | 244 | 245 | 251 | 524 | 188 |
| all, other | 70 | 252 | 291 | 252 | 521 | 73 |
| A, carbonate | 123 | -19 | 41 | 59 | 209 | 44 |
| A, sand | 696 | 384 | 340 | 387 | 559 | 95 |
| A, unqualified | 2353 | 138 | 208 | 153 | 473 | 158 |
| A, shale | 152 | 32 | 41 | 100 | 203 | 91 |
| A, sand+unqualified | 2979 | 213 | 236 | 223 | 511 | 189 |
| A, other | 68 | 252 | 275 | 252 | 430 | 69 |
| all extrapolated, carbonate | 35 | 22 | 103 | 53 | 490 | 48 |
| all extrapolated, sand | 92 | 249 | 258 | 274 | 513 | 121 |
| all extrapolated, unqualified | 547 | 114 | 100 | 179 | 525 | 156 |
| all extrapolated, shale | 20 | 43 | 99 | 237 | 317 | 228 |
| all extrapolated, sand+unqualified | 627 | 138 | 121 | 193 | 533 | 158 |
| all extrapolated, other | 1 | 50 | 50 | 50 | 50 | 0 |
| A extrapolated, carbonate | 34 | 22 | 89 | 47 | 488 | 46 |
| A extrapolated, sand | 86 | 249 | 276 | 274 | 489 | 119 |
| A extrapolated, unqualified | 469 | 81 | 71 | 170 | 518 | 149 |
| A extrapolated, shale | 20 | 43 | 99 | 237 | 317 | 228 |
| A extrapolated, sand+unqualified | 543 | 115 | 100 | 185 | 518 | 155 |
| A extrapolated, other | 1 | 50 | 50 | 50 | 50 | 0 |

Within-well carbonate → sand thickness (same filing): set all n 43, median 206 ft (P10 127, P90 397); set A n 38, median 198 ft; filings with the sand at or above the carbonate: 4.
Definition test: E_C -13, E_S 387, E_U 167, E_S − E_C 400, thickness 206 → **not supported**. Nomenclature test (unqualified = sand) → **not supported**.

T2, depth reference (sand + unqualified, interpolated):

| | n | median bias | mean bias | P50 abs | P90 abs | P50 abs dev. from median |
| --- | --- | --- | --- | --- | --- | --- |
| all, ground datum | 3302 | 244 | 245 | 251 | 524 | 189 |
| all, rig datum | 24 | 240 | 285 | 240 | 711 | 70 |
| all, vertical wells | 44 | 337 | 283 | 338 | 588 | 165 |
| all, horizontal wells | 2844 | 205 | 235 | 215 | 510 | 188 |
| all, horizontal, packet MD > TVD | 2518 | 200 | 205 | 210 | 514 | 189 |
| all, horizontal, packet MD = TVD | 291 | 247 | 222 | 251 | 483 | 175 |
| all, horizontal, packet MD < TVD (reported only) | 11 | 348 | 7566 | 348 | 652 | 155 |
| all, horizontal, packet no MD | 0 | | | | | |
| all, packets | 2856 | 208 | 236 | 218 | 512 | 189 |
| all, Full Wellbore | 474 | 327 | 298 | 336 | 594 | 122 |
| A, ground datum | 2960 | 212 | 236 | 222 | 510 | 189 |
| A, rig datum | 19 | 227 | 278 | 227 | 720 | 77 |
| A, vertical wells | 39 | 337 | 268 | 338 | 588 | 165 |
| A, horizontal wells | 2841 | 205 | 235 | 215 | 510 | 188 |
| A, horizontal, packet MD > TVD | 2517 | 200 | 205 | 210 | 514 | 189 |
| A, horizontal, packet MD = TVD | 291 | 247 | 222 | 251 | 483 | 175 |
| A, horizontal, packet MD < TVD (reported only) | 11 | 348 | 7566 | 348 | 652 | 155 |
| A, horizontal, packet no MD | 0 | | | | | |
| A, packets | 2855 | 208 | 236 | 218 | 512 | 189 |
| A, Full Wellbore | 124 | 258 | 236 | 261 | 461 | 104 |

Ground − rig (all): 4 ft → datum **inconclusive (n 3302/24)**. Horizontal − vertical (all): -132 ft; filed formation TVD deeper than the packet's total TVD: 19 picks → MD/TVD **not supported**.

T3, spatial interpolation (sand + unqualified, set all):

6-mile blocks with ≥ 5 wells: 93; share with median > +50 ft 0.84, < −50 ft 0.04; IQR of block medians [122,371] ft → **systematic (supported)**.
Dispersion about the median (P50 |e − median|): 188 ft → more than 1.5 × the reference layers (103 ft).

| | n | median bias | mean bias | P50 abs | P90 abs | P50 abs dev. from median |
| --- | --- | --- | --- | --- | --- | --- |
| gradient tercile 1 (2–68 ft/mi) | 1110 | 200 | 215 | 211 | 536 | 195 |
| gradient tercile 2 (68–100 ft/mi) | 1110 | 231 | 220 | 240 | 510 | 194 |
| gradient tercile 3 (100–997 ft/mi) | 1110 | 264 | 300 | 272 | 517 | 163 |
| interpolated | 3330 | 244 | 245 | 251 | 524 | 188 |
| extrapolated | 627 | 138 | 121 | 193 | 533 | 158 |

Lowest-gradient tercile: **steep-slope interpolation is not the cause**.

T4: structure(k) − structure(next: `eia-delaware-thirdbonespring-structure`) − isopach(k) at the scored wells: n 3317, median 3 ft, P50 |·| 32 ft, P90 |·| 144 ft → **consistent within half a contour interval**. Control: 720 wells over the map polygon of 29481 km² (data hull 29481 km²), average spacing 6.4 km (4 mi).
Loving County, sand class (all): {"sand":{"n":178,"medianBiasFt":311,"meanBiasFt":318,"p50AbsFt":311,"p90AbsFt":501,"dispersionP50Ft":67},"verdict":"Loving's 2 December result came from the class mix of its filings"}.

By county × class (n ≥ 10):

| | n | median bias | mean bias | P50 abs | P90 abs | P50 abs dev. from median |
| --- | --- | --- | --- | --- | --- | --- |
| all, sand, 109 Culberson | 45 | 260 | 235 | 260 | 325 | 35 |
| all, sand, 301 Loving | 178 | 311 | 318 | 311 | 501 | 67 |
| all, sand, 389 Reeves | 464 | 414 | 343 | 415 | 565 | 83 |
| all, sand, 475 Ward | 29 | 424 | 459 | 424 | 806 | 63 |
| all, sand, 495 Winkler | 19 | 746 | 747 | 746 | 952 | 104 |
| all, carbonate, 301 Loving | 46 | -14 | 7 | 24 | 106 | 24 |
| all, carbonate, 389 Reeves | 79 | -43 | 24 | 66 | 219 | 47 |
| all, unqualified, 109 Culberson | 254 | 257 | 278 | 259 | 456 | 106 |
| all, unqualified, 301 Loving | 1060 | 43 | 117 | 97 | 414 | 113 |
| all, unqualified, 371 Pecos | 42 | 318 | 359 | 318 | 810 | 225 |
| all, unqualified, 389 Reeves | 1050 | 200 | 290 | 223 | 522 | 187 |
| all, unqualified, 475 Ward | 218 | 309 | 255 | 319 | 564 | 154 |
| all, unqualified, 495 Winkler | 42 | 220 | 368 | 220 | 906 | 210 |
| all, shale, 109 Culberson | 10 | -97 | 342 | 107 | 1015 | 9 |
| all, shale, 301 Loving | 30 | 18 | -6 | 66 | 128 | 61 |
| all, shale, 389 Reeves | 99 | 51 | 35 | 109 | 207 | 85 |
| all, shale, 475 Ward | 10 | -62 | -60 | 62 | 153 | 31 |
| A, sand, 109 Culberson | 42 | 258 | 229 | 258 | 302 | 31 |
| A, sand, 301 Loving | 172 | 313 | 319 | 313 | 495 | 65 |
| A, sand, 389 Reeves | 443 | 416 | 340 | 418 | 562 | 80 |
| A, sand, 475 Ward | 19 | 412 | 382 | 412 | 483 | 35 |
| A, sand, 495 Winkler | 19 | 746 | 747 | 746 | 952 | 104 |
| A, carbonate, 301 Loving | 45 | -14 | 2 | 24 | 105 | 24 |
| A, carbonate, 389 Reeves | 69 | -52 | -28 | 64 | 198 | 39 |
| A, unqualified, 109 Culberson | 246 | 255 | 275 | 257 | 456 | 107 |
| A, unqualified, 301 Loving | 1014 | 36 | 113 | 91 | 382 | 105 |
| A, unqualified, 371 Pecos | 39 | 318 | 347 | 318 | 811 | 226 |
| A, unqualified, 389 Reeves | 848 | 140 | 281 | 152 | 491 | 167 |
| A, unqualified, 475 Ward | 165 | 300 | 243 | 309 | 535 | 158 |
| A, unqualified, 495 Winkler | 41 | 220 | 369 | 220 | 906 | 215 |
| A, shale, 109 Culberson | 10 | -97 | 342 | 107 | 1015 | 9 |
| A, shale, 301 Loving | 30 | 18 | -6 | 66 | 128 | 61 |
| A, shale, 389 Reeves | 99 | 51 | 35 | 109 | 207 | 85 |
| A, shale, 475 Ward | 10 | -62 | -60 | 62 | 153 | 31 |

Ten largest absolute errors (sand + unqualified, set A, interpolated):

| API | county | filed name | depth ft | MD ft | elevation ft | datum | map ft | error ft | dataset | profile |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4238941525 | 389 Reeves | 2ND BONE  SPRING | 88199 | 8265 | 2852 | GL | -5401 | 79946 | completions | horizontal |
| 4238941325 | 389 Reeves | 2ND BONE SPRING SANDSTONE | 8842 | 9021 | 25923 | GL | -5440 | -22521 | completions | horizontal |
| 4238941463 | 389 Reeves | 2ND BONE SPRING SANDSTONE | 8062.22 | 8081.33 | 8801 | GL | -4540 | -5279 | completions | horizontal |
| 4230135854 | 301 Loving | 2ND BONE SPRING | 10466 | 10485 | 7013 | GR | -7190 | -3737 | completions | horizontal |
| 4210934485 | 109 Culberson | 2ND BONE SPRING | 7201 | 7246 | 337 | GL | -3522 | 3342 | completions | horizontal |
| 4210934427 | 109 Culberson | 2ND BONE SPRING | 7334 | 7407 | 353 | GL | -3847 | 3134 | completions | horizontal |
| 4230136905 | 301 Loving | 2ND BS | 9776 | 10688 | 1 | GL | -6790 | 2985 | completions | horizontal |
| 4238942245 | 389 Reeves | SECOND BONE SPRING SAND | 9483.73 | 9500.59 | 604 | GL | -6454 | 2425 | completions | horizontal |
| 4230136844 | 301 Loving | 2ND BONE SPRING | 9647 | 9697 | 1025 | GR | -6453 | 2169 | completions | horizontal |
| 4230131794 | 301 Loving | BONE SPRING 2 | 7594 | 10450 | 2826 | GL | -6847 | -2079 | completions | horizontal |

### Third Bone Spring (`eia-delaware-thirdbonespring-structure`)

T1, by name class:

| | n | median bias | mean bias | P50 abs | P90 abs | P50 abs dev. from median |
| --- | --- | --- | --- | --- | --- | --- |
| all, carbonate | 252 | 67 | 83 | 100 | 287 | 77 |
| all, sand | 729 | 647 | 585 | 648 | 869 | 113 |
| all, unqualified | 3098 | 449 | 358 | 462 | 807 | 316 |
| all, shale | 140 | 182 | 248 | 187 | 613 | 133 |
| all, sand+unqualified | 3694 | 516 | 392 | 527 | 818 | 266 |
| all, mixed | 3 | 287 | 325 | 287 | 693 | 292 |
| all, other | 10 | 696 | 720 | 696 | 935 | 76 |
| A, carbonate | 233 | 66 | 71 | 94 | 265 | 70 |
| A, sand | 632 | 644 | 576 | 645 | 866 | 119 |
| A, unqualified | 2509 | 219 | 303 | 279 | 807 | 271 |
| A, shale | 139 | 182 | 244 | 187 | 613 | 133 |
| A, sand+unqualified | 3028 | 414 | 348 | 431 | 821 | 319 |
| A, mixed | 2 | -5 | 344 | 5 | 693 | 0 |
| A, other | 5 | 641 | 657 | 641 | 1041 | 229 |
| all extrapolated, carbonate | 43 | 15 | -14 | 66 | 268 | 51 |
| all extrapolated, sand | 113 | 595 | 574 | 595 | 707 | 69 |
| all extrapolated, unqualified | 515 | 252 | 271 | 349 | 924 | 338 |
| all extrapolated, shale | 24 | -96 | 74 | 144 | 371 | 50 |
| all extrapolated, sand+unqualified | 621 | 359 | 324 | 408 | 870 | 299 |
| A extrapolated, carbonate | 36 | 15 | -10 | 66 | 296 | 51 |
| A extrapolated, sand | 87 | 596 | 570 | 596 | 697 | 64 |
| A extrapolated, unqualified | 416 | 95 | 177 | 282 | 845 | 271 |
| A extrapolated, shale | 24 | -96 | 74 | 144 | 371 | 50 |
| A extrapolated, sand+unqualified | 501 | 242 | 245 | 334 | 823 | 337 |

Within-well carbonate → sand thickness (same filing): set all n 135, median 595 ft (P10 467, P90 814); set A n 126, median 593 ft; filings with the sand at or above the carbonate: 1.
Definition test: E_C 67, E_S 647, E_U 449, E_S − E_C 580, thickness 595 → **supported**. Nomenclature test (unqualified = sand) → **not supported**.

T2, depth reference (sand + unqualified, interpolated):

| | n | median bias | mean bias | P50 abs | P90 abs | P50 abs dev. from median |
| --- | --- | --- | --- | --- | --- | --- |
| all, ground datum | 3649 | 516 | 392 | 526 | 819 | 267 |
| all, rig datum | 36 | 418 | 377 | 435 | 789 | 218 |
| all, vertical wells | 59 | 628 | 594 | 628 | 837 | 63 |
| all, horizontal wells | 2882 | 386 | 335 | 405 | 813 | 315 |
| all, horizontal, packet MD > TVD | 2496 | 326 | 310 | 356 | 797 | 316 |
| all, horizontal, packet MD = TVD | 329 | 557 | 463 | 569 | 942 | 241 |
| all, horizontal, packet MD < TVD (reported only) | 18 | 584 | 529 | 584 | 1033 | 210 |
| all, horizontal, packet no MD | 0 | | | | | |
| all, packets | 2893 | 388 | 334 | 408 | 807 | 311 |
| all, Full Wellbore | 801 | 644 | 603 | 647 | 870 | 77 |
| A, ground datum | 3007 | 415 | 348 | 431 | 821 | 319 |
| A, rig datum | 20 | 339 | 327 | 364 | 791 | 430 |
| A, vertical wells | 52 | 628 | 592 | 628 | 723 | 58 |
| A, horizontal wells | 2871 | 384 | 333 | 402 | 813 | 316 |
| A, horizontal, packet MD > TVD | 2496 | 326 | 310 | 356 | 797 | 316 |
| A, horizontal, packet MD = TVD | 329 | 557 | 463 | 569 | 942 | 241 |
| A, horizontal, packet MD < TVD (reported only) | 18 | 584 | 529 | 584 | 1033 | 210 |
| A, horizontal, packet no MD | 0 | | | | | |
| A, packets | 2893 | 388 | 334 | 408 | 807 | 311 |
| A, Full Wellbore | 135 | 723 | 641 | 728 | 939 | 127 |

Ground − rig (all): 98 ft → datum **not supported**. Horizontal − vertical (all): -242 ft; filed formation TVD deeper than the packet's total TVD: 33 picks → MD/TVD **supported**.

T3, spatial interpolation (sand + unqualified, set all):

6-mile blocks with ≥ 5 wells: 89; share with median > +50 ft 0.87, < −50 ft 0.04; IQR of block medians [129,669] ft → **systematic (supported)**.
Dispersion about the median (P50 |e − median|): 266 ft → more than 1.5 × the reference layers (103 ft).

| | n | median bias | mean bias | P50 abs | P90 abs | P50 abs dev. from median |
| --- | --- | --- | --- | --- | --- | --- |
| gradient tercile 1 (7–64 ft/mi) | 1229 | 555 | 432 | 564 | 757 | 167 |
| gradient tercile 2 (64–100 ft/mi) | 1229 | 527 | 374 | 541 | 793 | 248 |
| gradient tercile 3 (100–948 ft/mi) | 1229 | 454 | 373 | 468 | 871 | 318 |
| interpolated | 3694 | 516 | 392 | 527 | 818 | 266 |
| extrapolated | 621 | 359 | 324 | 408 | 870 | 299 |

Lowest-gradient tercile: **steep-slope interpolation is not the cause**.

T4: structure(k) − structure(next: `eia-delaware-wolfcamp-a-structure`) − isopach(k) at the scored wells: n 3690, median 4 ft, P50 |·| 38 ft, P90 |·| 146 ft → **consistent within half a contour interval**. Control: 1050 wells over the map polygon of 30672 km² (data hull 30672 km²), average spacing 5.4 km (3.4 mi).
Loving County, sand class (all): {"sand":{"n":144,"medianBiasFt":727,"meanBiasFt":640,"p50AbsFt":729,"p90AbsFt":1001,"dispersionP50Ft":110},"verdict":"Loving's 2 December result came from the class mix of its filings"}.

By county × class (n ≥ 10):

| | n | median bias | mean bias | P50 abs | P90 abs | P50 abs dev. from median |
| --- | --- | --- | --- | --- | --- | --- |
| all, sand, 109 Culberson | 47 | 830 | 796 | 830 | 1135 | 84 |
| all, sand, 301 Loving | 144 | 727 | 640 | 729 | 1001 | 110 |
| all, sand, 389 Reeves | 426 | 625 | 515 | 627 | 748 | 79 |
| all, sand, 475 Ward | 87 | 698 | 687 | 698 | 971 | 94 |
| all, sand, 495 Winkler | 20 | 806 | 805 | 806 | 927 | 81 |
| all, carbonate, 109 Culberson | 11 | -29 | -43 | 114 | 153 | 103 |
| all, carbonate, 301 Loving | 73 | 108 | 142 | 108 | 398 | 49 |
| all, carbonate, 389 Reeves | 126 | 26 | 60 | 69 | 247 | 80 |
| all, carbonate, 475 Ward | 29 | 116 | 112 | 129 | 327 | 45 |
| all, carbonate, 495 Winkler | 11 | 19 | 26 | 79 | 256 | 73 |
| all, unqualified, 109 Culberson | 275 | 735 | 541 | 735 | 876 | 117 |
| all, unqualified, 301 Loving | 1018 | 86 | 191 | 107 | 739 | 143 |
| all, unqualified, 371 Pecos | 43 | 623 | 550 | 666 | 1259 | 301 |
| all, unqualified, 389 Reeves | 1168 | 503 | 395 | 511 | 760 | 200 |
| all, unqualified, 475 Ward | 474 | 576 | 501 | 582 | 900 | 210 |
| all, unqualified, 495 Winkler | 120 | 240 | 359 | 245 | 804 | 283 |
| all, shale, 389 Reeves | 78 | 152 | 196 | 152 | 526 | 86 |
| all, shale, 475 Ward | 35 | 423 | 266 | 423 | 503 | 234 |
| all, shale, 495 Winkler | 11 | 619 | 609 | 619 | 746 | 106 |
| A, sand, 109 Culberson | 42 | 839 | 802 | 839 | 1135 | 60 |
| A, sand, 301 Loving | 124 | 734 | 655 | 734 | 1011 | 133 |
| A, sand, 389 Reeves | 394 | 624 | 506 | 625 | 748 | 87 |
| A, sand, 475 Ward | 53 | 679 | 650 | 679 | 853 | 75 |
| A, sand, 495 Winkler | 19 | 806 | 798 | 806 | 927 | 81 |
| A, carbonate, 301 Loving | 73 | 108 | 142 | 108 | 398 | 49 |
| A, carbonate, 389 Reeves | 118 | 24 | 41 | 67 | 220 | 78 |
| A, carbonate, 475 Ward | 22 | 104 | 64 | 116 | 320 | 24 |
| A, carbonate, 495 Winkler | 10 | -5 | 20 | 66 | 256 | 70 |
| A, unqualified, 109 Culberson | 265 | 735 | 534 | 735 | 876 | 117 |
| A, unqualified, 301 Loving | 922 | 59 | 151 | 95 | 739 | 111 |
| A, unqualified, 371 Pecos | 31 | 732 | 673 | 846 | 1261 | 194 |
| A, unqualified, 389 Reeves | 868 | 414 | 338 | 422 | 766 | 284 |
| A, unqualified, 475 Ward | 312 | 450 | 416 | 454 | 870 | 297 |
| A, unqualified, 495 Winkler | 111 | 231 | 334 | 240 | 796 | 253 |
| A, shale, 389 Reeves | 78 | 152 | 196 | 152 | 526 | 86 |
| A, shale, 475 Ward | 34 | 403 | 253 | 403 | 494 | 102 |
| A, shale, 495 Winkler | 11 | 619 | 609 | 619 | 746 | 106 |

Ten largest absolute errors (sand + unqualified, set A, interpolated):

| API | county | filed name | depth ft | MD ft | elevation ft | datum | map ft | error ft | dataset | profile |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4238941832 | 389 Reeves | 3RD BONE SPRING | 8714 | 8831 | 31878 | GL | -5114 | -28278 | completions | horizontal |
| 4238941325 | 389 Reeves | 3RD BONE SPRING SANDSTONE | 9414 | 9593 | 25923 | GL | -6224 | -22733 | completions | horizontal |
| 4230135232 | 301 Loving | BONE SPRING 3 | 10647 | 10792 | 22856 | GL | -7688 | -19897 | completions | horizontal |
| 4230137081 | 301 Loving | BONE SPRING 3 | 11444 | 11530 | 12863 | GL | -7934 | -9353 | completions | horizontal |
| 4238941463 | 389 Reeves | 3RD BONE SPRING SANDSTONE | 8782.19 | 8801 | 8801 | GL | -5317 | -5336 | completions | horizontal |
| 4230135854 | 301 Loving | 3RD BONE SPRING | 11625 | 11644 | 7013 | GR | -7936 | -3324 | completions | horizontal |
| 4210934427 | 109 Culberson | 3RD BONE SPRING | 7929 | 8000 | 353 | GL | -4552 | 3024 | completions | horizontal |
| 4210934485 | 109 Culberson | 3RD BONE SPRING | 7456 | 7501 | 337 | GL | -4293 | 2826 | completions | horizontal |
| 4230131794 | 301 Loving | BONE SPRING 3 | 7992 | 10848 | 2826 | GL | -7962 | -2796 | completions | horizontal |
| 4230131788 | 301 Loving | BONE SPRING 3 | 7898.51 | 10716.51 | 2788 | GR | -7802 | -2692 | completions | horizontal |

### Reference layers (T3b): set A, exact names, interpolated

| | n | median bias | mean bias | P50 abs | P90 abs | P50 abs dev. from median |
| --- | --- | --- | --- | --- | --- | --- |
| eia-delaware-wolfcamp-a-structure | 164 | 100 | 114 | 125 | 314 | 103 |
| eia-delaware-delaware-mountain-group-structure | 8503 | 44 | -14 | 50 | 148 | 29 |

Excluded rows and picks: marked not encountered 61; A: no filed elevation 463; all: no filed elevation 530; depth zero or missing 352; all: outside the map 68; base pick 51; A: outside the map 32; A: no location 8; all: no location 8.

### Names in each class (ten most frequent, filed rows before exclusions)

- cycle 1, carbonate: 1ST BONE SPRING CARB (35); 1ST BONE SPRING CARBONATE (28); 1ST BONE SPRING LIME (25); 1ST BONE SPRING_CARB (15); 1ST BONE LIME (10); 1ST BONE SPRINGS LIME (7); BONE SPRING 1ST CARB (6); 1ST BSPG_CARB (6); BONE SPRING 1 CARBONATE (5); 1ST BONE SPRING LIMESTONE (4)
- cycle 1, other: FIRST BONE SPRING UPPER (51); FIRST BONE SPRING LOWER (49); FIRST BONE UPPER (47); 1ST BONE SPRING UPPER (4); 1ST BONE SPRINGS B (4); 1ST BONE SPRINGS A (2); FIRST BONE LOWER (1)
- cycle 1, sand: 1ST BONE SPRING SAND (584); 1ST BONE SPRING SANDSTONE (435); FIRST BONE SPRING SAND (222); FIRST BONE SPRING SAND UPPER (156); FIRST BONE SPRING SANDSTONE (37); FIRST BONE SPRING_SAND UPPER (30); 1ST BONE SAND (18); 1ST_BS_SD_CLEAN (15); 1ST_BS_SAND_UPR_BASE (13); BONE SPRING 1ST SAND (12)
- cycle 1, shale: FIRST BONE SPRING SHALE (12); 1ST BONE SHALE (11); BONE SPRING 1 SHALE (8); FIRST BONE SHALE (3); BONE SPRING SHALE 1 (3); 1ST BONE SPRINGS SHALE (2); 1ST BONE SPRING - SHALE (2); FIRST BONE PRING SHALE (2)
- cycle 1, unqualified: 1ST BONE SPRING (1658); FIRST BONE SPRING (600); BONE SPRING 1 (548); BONE SPRING 1ST (258); 1ST BONE SPRINGS (203); 1ST  BONE SPRINGS (74); BSPG1 (49); BONE SPRINGS 1 (48); FIRST BONE SRING (33); FIRST BONE SPRINGS (31)
- cycle 2, carbonate: 2ND BONE SPRING LIME (79); 2BONE SPRING LIME (69); 2ND BONE SPRING LIMESTONE (34); 2ND BONE SPRING CARB (22); 2ND BONE SPRING CARBONATE (17); 2ND BONE SPRING_LM (13); 2ND BONE LIME (10); SECOND BONE SPRING LIME (9); SECOND BONE SPRING CARBONATE (9); 2BONE SPRINGS LIME (8)
- cycle 2, other: SECOND BONE UPPER (69); SECOND BONE SPRING UPPER (66); SECOND BONE SPRING LOWER (37); SECOND BONE LOWER (9); 2ND BONE SPRINGS B (5); 2ND BONE SPRING UPPER (2); 2ND BONE SPRINGS A (2); LOWER 2ND BONE SPRING (1)
- cycle 2, sand: 2ND BONE SPRING SAND (667); 2ND BONE SPRING SANDSTONE (405); SECOND BONE SPRING SAND (197); SECOND BONE SPRING_SAND (155); BONE SPRING BS2S (52); SECOND BONE SPRING SANDSTONE (26); 2ND BONE SPRINGS SANDSTONE (23); SECOND BONE SPRNG_SAND (22); 2ND BONE SAND (19); SECOND BONE SPRING LOWER (SAND) (11)
- cycle 2, shale: SECOND BONE SPRING_SHALE (125); 2ND BONE SPRING SHALE (124); SECOND BONE SPRING SHALE (70); SECOND BONE SPRING UPPER (SHALE) (27); SECONG BONE SPRING UPPER (SHALE) (26); 2ND_BS_SH_MKR (11); 2ND BONE SHALE (11); 2ND_BS_SH_B (9); 2ND_BS_SH_LWR_B (6); 2ND BONE SPRINGS SHALE (2)
- cycle 2, unqualified: 2ND BONE SPRING (3136); BONE SPRING 2 (1977); SECOND BONE SPRING (607); 2ND BONE SPRINGS (416); BONE SPRING 2ND (257); 2ND BONE  SPRING (158); BONE SPRINGS 2 (58); 2ND BS (57); SECOND BONE SPRINGS (37); BSPG2 (31)
- cycle 3, carbonate: 3RD BONE SPRING CARB (110); 3RD BONE SPRING CARBONATE (102); 3RD BONE SPRING LIME (101); 3RD BONE SPRING LIMESTONE (36); THIRD BONE SPRING CARB (21); 3BONE SPRING LIME (18); THIRD BONE SPRING CARBONATE (15); BONE SPRING 3 CARBONATE (14); 3RD BONE SPRING - CARB (11); 3RD BONE LIME (11)
- cycle 3, mixed: 3RD BONE SPRING SAND CARBONATE (2); THIRD BONE SPRING CARB/SHALE (1); THIRD BONE SPRING SHALE LIME (1)
- cycle 3, other: THIRD BONE SPRING A (4); 3RD BONE SPRING A BASE (3); UPPER 3RD BONE SPRING (2); LOWER 3RD BONE SPRING (2); THIRD BONE SPRING D (2); BONE SPRING 3 B (2); 3RD BONE "B" SND (2); 3RD BONE SPRING COMPOSITE MIDDLE (1); 3RD BONE SPRINGS A (1); 3RD BONE SPRING UPPER "A" (1)
- cycle 3, sand: 3RD BONE SPRING SAND (608); 3RD BONE SPRING SANDSTONE (364); THIRD BONE SPRING SAND (212); THIRD BONE SPRING_SAND (182); 3RD BONE SAND (34); BONE SPRING BS3S (27); THIRD BONE SPRING SANDSTONE (25); BONE SPRING 3 SAND (22); 3RD BONE SPRINGS SANDSTONE (20); 3RD BONE SPRING SD (15)
- cycle 3, shale: THIRD BONE SPRING_SHALE (99); THIRD BONE SPRING SHALE (64); 3RD BONE SPRING SHALE (50); BONE SPRING 3 SHALE (17); 3RD BONE SHALE (13); THIRD BONE SPRING UPPER(SHALE) (5); 3RD BONE SPRING - SHALE (5); 3RD BONE SPRING_SH (5); BONE SPRING 3 LOWER SHALE (5); 3RD BSPG_SH (4)
- cycle 3, unqualified: 3RD BONE SPRING (3580); BONE SPRING 3 (1865); THIRD BONE SPRING (845); 3RD BONE SPRINGS (607); BONE SPRING 3RD (223); 3RD BONE  SPRING (156); THIRD BONE SPRINGS (58); BONE SPRINGS 3 (57); BONE SPRING BS3 (47); 3RD BS (43)

## Addendum, 4 December 2026 (after the run; nothing re-scored)

At the coordinator's request, the name rule criticised above was changed after this run (commit 1e21a44):

- `frontend/lib/geology/regional/sources.ts`: for the First, Second and Third Bone Spring maps, only a top named as the
  cycle's carbonate (lime) member is an exact match. Tops named as the sand, the shale, a qualified part, several
  members or the bare cycle name are interpretive. The Avalon and every other layer are unchanged.
- `matchFiledName(name, layer, { ignoreMember: true })` keeps the rule this run used. This script and the 1–2 December
  validation scripts call it that way, so re-running them reproduces the numbers above.
- The name classifier moved unchanged from this script to `frontend/lib/geology/regional/bone-spring-names.ts`, so
  the classes used at run time are the classes measured here.
- The investigation report compares a carbonate-named top first. Beside the unadjusted difference, it states the
  class of the filed name and that class's measured median from this document. The maps are not adjusted.

The numbers in this document are unchanged.

