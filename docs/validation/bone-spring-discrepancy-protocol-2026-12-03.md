# Bone Spring layers against filed tops: what causes the offset (pre-registered protocol, 3 December 2026)

Status: **registered before any test below was scored.** This file and the name survey
(`frontend/scripts/survey-bone-spring-names.ts`) are committed before the scoring script is written or run.
Nothing below will be changed after results are seen. If a defect is found after the run, the results document
will say so, describe the fix, and the run will not be re-scored.

## The finding under investigation

The 2 December validation (`regional-layer-bulk-results-2026-12-02.md`) found EIA's First, Second and Third Bone
Spring structure layers shallower than the tops operators filed by median 535, 194 and 387 ft (set A,
interpolated). Other layers from the same publisher and vendor agree to 37–85 ft at the median: Delaware Wolfcamp
A/B, Avalon and Delaware Mountain Group.

Five candidate causes are tested:

1. nomenclature;
2. stratigraphic definition;
3. depth reference (datum, and MD vs TVD);
4. spatial interpolation;
5. limitations of the source maps.

## What was seen before registration

- **The 2 December results.** All their numbers, including:
  - in Loving County the Second and Third Bone Spring biases were 49 and 89 ft;
  - names the layer matching treats as interpretive agreed better for the Second and Third Bone Spring.
- **EIA's report** "Permian Basin: Wolfcamp and Bone Spring Shale Plays, Geology review" (July 2019), pp. 15–25:
  - **Members.** EIA lists the Bone Spring members from top to bottom: "Bone Spring Lime, Avalon, Frist Bone
    Spring Carbonate, Frist Bone Spring Sand, Second Bone Spring Carbonate, Second Bone Spring Sand, Third Bone
    Spring Carbonate, and Third Bone Spring Sand" (p. 16, EIA's spelling).
  - **Mapped units.** It maps "Avalon, Frist Bone Spring, Second Bone Spring, and Third Bone Spring" (p. 16),
    "with the sandstone members in the base of each interval" (p. 17). The Avalon is "within the First Bone
    Spring Carbonate".
  - **Control wells:** Avalon 520, First Bone Spring 650, Second Bone Spring 720, Third Bone Spring 1,050.
  - **Picks:** DrillingInfo (Enverus) log interpretations.
  - **Elevation:** drill-site elevation reference minus TVD (layer metadata).
- **Counts of filed names** in the Delaware Basin counties: 003, 109, 165, 243, 301, 371, 389, 475, 495. These
  come from the survey script; no depth, map value or error was computed. Examples (wells):

  | Filed name | Wells |
  | --- | --- |
  | 3RD BONE SPRING | 1,918 |
  | 2ND BONE SPRING | 1,582 |
  | 1ST BONE SPRING | 815 |
  | 3RD BONE SPRING SAND | 326 |
  | 3RD BONE SPRING CARBONATE | 70 |
  | 3RD BONE SPRING LIME | 56 |
  | 2ND BONE SPRING LIME | 43 |
  | 1ST BONE SPRING CARBONATE | 21 |

The stated hypothesis follows from EIA's text, before any class-level number was seen:

- each EIA unit is a carbonate member over its sandstone, so its mapped top is the top of the carbonate;
- most operators' "1st/2nd/3rd Bone Spring" tops are the sand.

## Population

- **Wells:** every well in the bulk store in the counties whose extent meets the Bone Spring layers' bounding box
  (the nine above).
- **Filings:** W-2/G-1 packets and Full Wellbore filings, read-only. Rows with depth ≤ 0, marked "not
  encountered", or base picks ("BASE", "BASAL") are excluded and counted.
- **Location:** `bestLocation` (picks.ts), as in the 2 December protocol.
- **Map value:** `valueAt` of the layer. `interpolated` is the primary set; `extrapolated` is reported apart;
  `outside` is excluded.
- **Error:** map − filed subsea (filed elevation − filed depth), ft. Positive means the map is shallower.
- **Primary set A:** filings dated after the layer's publication (2019-03-25), as on 2 December.
- **Secondary set "all":** every filing whatever its date. Nomenclature and definition do not depend on
  independence from the map's control, and the carbonate-named samples are small. Both are reported.
- **No correction** is applied to any map or filing, and no observation is dropped. Screening appears only where
  stated, beside the full numbers.

## Name classes (fixed rules)

Names are upper-cased, with `_ - / ( ) , . "` replaced by spaces.

**Cycle.** A name belongs to cycle k (1, 2, 3) if it contains BONE, BSPG or BS together with an ordinal for k:

- k = 1: 1ST, FIRST, FRIST, 1, `1BONE`, BSPG1, BS1, BS1S;
- k = 2: 2ND, SECOND, SECONG, 2, `2BONE`, BSPG2, BS2, BS2S;
- k = 3: 3RD, 3 RD, THIRD, 3, `3BONE`, BSPG3, BS3, BS3S.

A name with ordinals of more than one cycle is excluded. So is a name that also names another unit: WOLFCAMP,
DEAN, AVALON, CHERRY, BRUSHY, MORROW or PHANTOM.

**Lithology class** within a cycle:

- **sand:** SAND, SANDSTONE, SD, SS, SN, SNDST, or a BS1S/BS2S/BS3S code;
- **carbonate:** CARB, CARBONATE, LIME, LIMESTONE, LM, LS, DOLO, DOLOMITE;
- **shale:** SHALE, SH;
- **mixed:** tokens of two of the above; reported, not used in the tests;
- **unqualified:** none of the above and no UPPER, LOWER, MIDDLE, MID or bench letter;
- **other-qualified:** the rest, such as "SECOND BONE UPPER"; reported only.

**Avalon base.** Names containing AVALON and BASE, LOWER or LWR are a separate descriptive class, compared with
the First Bone Spring layer. They are base picks only when named BASE.

**One pick per well, cycle and class.** Within a filing, the shallowest row of the class. Across filings, the
2 December R2 order: elevation filed, packet over Full Wellbore, approved, latest. A well with no filed
elevation in the set is excluded and counted.

## Tests and decision rules

Minimum sample for a verdict: n ≥ 30 for a class median, and n ≥ 10 per county cell. Below that the result is
reported as "inconclusive (n)".

### T1. Nomenclature and stratigraphic definition (carbonate top vs sand top)

For each cycle k, compute the median error of the carbonate (E_C), sand (E_S), unqualified (E_U) and shale (E_Sh)
classes, in set A and in set "all".

**Within-well thickness.** For wells whose same filing has both a carbonate-class and a sand-class top of cycle
k, with the sand deeper: t_k = sand depth − carbonate depth. Report the median t_k and n.

**H-definition (EIA's top is the carbonate top) is supported for cycle k if all of the following hold:**

- |E_C| ≤ 100 ft (one-fifth of the 500-ft contour interval);
- E_S ≥ 150 ft;
- E_S − E_C ≥ 150 ft;
- |(E_S − E_C) − median t_k| ≤ 100 ft, where t_k is computable (n ≥ 10).

It is decided on set "all". Set A is reported as a check.

**H-nomenclature (unqualified names denote the sand) is supported if** |E_U − E_S| ≤ 75 ft and
|E_U − E_C| ≥ 150 ft. Otherwise the unqualified class is reported as mixed or carbonate.

**First Bone Spring and Avalon.** In addition, report the Avalon-base class against the First Bone Spring layer.

### T2. Depth reference

**Datum.** Within the sand + unqualified classes of each cycle, compute the median error of ground-datum
(GL/GR) and rig-datum (KB/RKB/DF/RT) filings. A rig height is physically ≤ ~35 ft. Datum is a material cause
only if the ground − rig difference is ≥ 100 ft and n ≥ 30 in each.

**MD vs TVD.** Packet rows carry TVD and MD, from the sand + unqualified classes. For each cycle report:

- the median error of vertical-profile and horizontal-profile wells;
- for horizontal wells, the shares and medians of rows with MD > TVD + 10 ft, MD = TVD (±10 ft), or no MD
  filed;
- rows whose filed formation TVD exceeds the packet's total TVD.

MD/TVD is a material cause if either:

- vertical wells' median error is ≥ 100 ft smaller than horizontal wells' (n ≥ 30 each); or
- in horizontal wells, the MD = TVD rows are ≥ 100 ft more positive than the MD > TVD rows.

Full Wellbore rows (depth as filed) are reported apart.

### T3. Spatial interpolation

From the sand + unqualified classes of each cycle, set "all", interpolated:

- **(a) Block medians.** Use 6-mile statewide blocks with ≥ 5 wells. Report the count of blocks, the share with
  median error > +50 ft, the share < −50 ft, and the IQR of block medians. A systematic, non-interpolation bias
  is supported if ≥ 80% of blocks are > +50 ft. A sign mix (< 60% either way) points to interpolation.
- **(b) Dispersion about the median.** Compare the P50 of |e − median e| with the same statistic for the
  Delaware Wolfcamp A and Delaware Mountain Group layers, computed on their 2 December set A populations by the
  same rule (exact names only). If the Bone Spring dispersion is within 1.5 times theirs, interpolation is no
  worse there than on layers that agree.
- **(c) Map gradient.** Measure the gradient from `valueAt` at ±0.5 mi east–west and north–south. Report median
  error by gradient tercile. Steep-slope interpolation is not the cause if the lowest tercile's median is
  ≥ 150 ft.
- **(d) Map status.** Report interpolated vs extrapolated.

### T4. Source-map limitations

- **(a) Internal consistency.** At every scored well of cycle k (sand + unqualified, all), compare EIA's own
  isopach I_k with S_k − S_{k+1}. S_{k+1} is the next layer down; for the Third Bone Spring it is Delaware
  Wolfcamp A. Report the median and P90 of |S_k − S_{k+1} − I_k|. If the P90 exceeds 250 ft (half a contour
  interval), the layers are not mutually consistent: a limitation of the published grids, reported as such.
- **(b) Control density.** Use EIA's stated control-well counts and the area of each layer's map polygon
  (km², from the layer data). Report average well spacing. Descriptive.
- **(c) Loving County.** Report a table by county × class (n ≥ 10). If Loving's sand-class median is ≥ 150 ft, the
  2 December Loving result came from the class mix of Loving filings. If it is < 150 ft (n ≥ 10), the maps
  differ from the filings in Loving, and that is reported as a spatial or source-map effect.

## Outputs

- `docs/validation/bone-spring-discrepancy-results-2026-12-03.md`: every number above, a verdict per cause, and
  the outliers (ten largest |error| per cycle, sand + unqualified, set A).
- `docs/validation/bone-spring-discrepancy-results-2026-12-03.json`: the same numbers, aggregates only.
- The script: `frontend/scripts/investigate-bone-spring.ts`.

## How the result will be used (fixed now)

The published surfaces are not changed:

- `regional_geology`, `regional_cross_section` and `formation_profile` keep EIA's value as the value;
- beside it they state the measured error, P50/P90 and the median bias, for that layer and area, with n;
- for the Bone Spring layers they also state the bias by name class found here, and cite this document.

No filed top is reclassified automatically. A reader is told which class of filed top the map agrees with.
