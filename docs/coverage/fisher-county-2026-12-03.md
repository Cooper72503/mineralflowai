# Fisher County (TRRC county 151): rock and well data coverage

Assessment for item 11 of the 3 December 2026 brief. Data were run and web pages read on 3–4 December 2026.
Nothing was downloaded, requested or sent. Drafts for Cooper's approval are in `docs/welllogs/requests/`.

Setting: TRRC District 7B, on the Eastern Shelf east of the Midland Basin.

Reproduce from `frontend/` at commit 8a658f4:

```
npx tsx scripts/county-coverage.ts 151 --json out.json --md out.md \
  --log-manifest logs.csv --wells-manifest wells.csv
```

The script reads two local stores, both read-only:
- the TRRC bulk store, built 2026-12-01: Full Wellbore as of 2026-11-24, completion packets 2020-08-31 to 2026-11-29, oil annual report field tables for 2025, and the field list;
- the TRRC Well Log List catalogue, built 2026-12-02.

The Supabase `trrc_well_logs` table, queried read-only on 3 December, holds the same 748 Fisher records as the local catalogue.

## The answer

**Why Fisher has no usable rock measurements in our data.**

1. **No core analysis.**
   - No public dataset we hold or found has a core analysis for a Fisher well.
   - The USGS Core Research Center (CRC) catalogue lists one Fisher core, with no analysis.
   - Core porosity and permeability have been published for Fisher, but they come from unpublished operator core reports.
   - The only core-plug measurements MineralFlow holds are from Ochiltree County (NETL Farnsworth).
2. **The logs are images or not acquired.**
   - 736 of the 748 Fisher logs on TRRC's Well Log Lists are TIFF images.
   - No digitised curve family has passed validation (`RASTER_VALIDATION.passed` is empty; see `docs/validation/raster-log-kgs-results-2026-12-02.md` and `raster-log-hybrid-kansas-results-2026-12-02.md`). So an image cannot become a measurement.
   - The 12 LAS files, on 11 wells, are listed but have not been acquired.
3. **Most wells have no listed log at all.** 3,633 of the county's 4,186 wellbores have none:
   - 1,671 were completed before 1985, when Texas began requiring a log for each new, deepened or plugged well.
   - 412 were completed between 1985 and June 2004. Their logs are on paper and microfiche at TRRC, and in the TRRC collection at BEG's Geophysical Log Facility.
   - 1,432 have no completion date in Full Wellbore.
4. **BEG's catalogues are not integrated, pending permission.** These are CONTINUUM, the Austin and Midland core inventories, and the Geophysical Log Facility holdings.

**Public but not acquired.** In rough order of value per dollar:

| Data | Size or count | How to get it | Published cost |
| --- | --- | --- | --- |
| LAS files on TRRC's lists | 12 files, 87.1 MB | Energy-Depot quote | Public Information Act rates; quote needed |
| TIFF logs on TRRC's lists | 736 files, 3,848 MB | Energy-Depot quote | Public Information Act rates; quote needed |
| TRRC's 1985–2004 logs, as BEG scans | 412 wellbores | BEG Geophysical Log Facility | $10 per log |
| Production Data Query dump (lease production, 1993 on) | 3.48 GB | TRRC MFT download | Free |
| Gas annual report field tables | 12 files, about 4.2 MB | TRRC MFT download | Free |
| Fisher core T712 | One core | Visit the USGS CRC | No fee stated |
| BEG core inventories | — | Request from BEG | Free on request |
| Older completion packets | — | TRRC Central Records | Published price list (section 4) |
| Published studies | — | Purchase | RI 197 digital is $26 |

**Missing: not public, or never created.**
- The core analyses behind the Claytonville studies: two wells' core reports, which the studies call unpublished.
- Logs that were never filed before the 1985 requirement, unless they were donated to BEG or are held by operators.
- Lease production before 1993, which is not in TRRC's data sets.

## 1. What MineralFlow holds for Fisher

| Holding | Fisher |
| --- | --- |
| Full Wellbore wellbores | 4,186 (2,252 plugged) |
| Located wells (TRRC well layers) | 3,835 |
| Wellbores with a filed formation top | 1,107; 1,271 have some Full Wellbore formation record |
| Completion packets (2020-08-31 on) | 345 packets on 261 wells |
| Completion decade (Full Wellbore) | 1940s 21; 1950s 123; 1960s 103; 1970s 343; 1980s 1,316; 1990s 183; 2000s 130; 2010s 274; 2020s 204; unknown 1,487. These use the original completion date or the first completion segment. The era table in section 2 also uses later segments and packets, which leaves 1,432 wellbores undated. |
| Logs on TRRC's Well Log Lists | 748 records on 554 wells; lists from 2006-08 to 2026-10 |
| — TIFF | 736 files, 3,848 MB as listed; 18 have no size |
| — LAS | 12 files on 11 wells, 87.1 MB; lists from 2020-02 to 2025-12 |
| Log families (wells) | resistivity 361, neutron 150, density 143, gamma ray 48, other 29, SP 20, MWD 9, cased hole 7, bond 5, sonic 5, PE 1 |
| Log files held | none |
| Core catalogue records | 1 (USGS CRC library T712) |
| Core measurements | none |
| Fields | 303 touch the county; 283 are Fisher's own (single-county): oil 253, oil and gas 21, gas 9 |
| Field production held | 2025 oil annual report field tables: 274 own fields, 56 with 2025 oil, 399,430 bbl in 2025 |
| Cumulative oil, own fields | 222,907,441 bbl |
| Not held | 9 own gas fields absent from the oil tables; gas field tables; lease production (Production Data Query) |

Production from multi-county fields is a field total and is not attributed to Fisher. Two such fields matter here:

| Field | Fisher wells in the index | Other counties | 2025 field total |
| --- | --- | --- | --- |
| Garden City, S. (Wolfcamp) | 75 | 8 | 3,530,878 bbl |
| Sylvester, East (Strawn) | 52 | 2 | 1,360,620 bbl |

**Regional maps.** Of the 3,835 located wells, 62 lie inside the Permian Basin framework extent, and none lie inside a mapped sub-basin. Only two published contour maps reach the county, at its western edge.

| Map layer | Wells read by interpolation | Wells read by extrapolation | Measured error (no Fisher cell, so the Midland Basin layer-wide figure is used) |
| --- | --- | --- | --- |
| EIA Midland Wolfcamp C (2020) | 134 | 181 | n 81; P50 333 ft; P90 538 ft; median bias −281 ft |
| EIA Midland Wolfcamp D (2020) | 339 | 114 | n 153; P50 100 ft; P90 610 ft; median bias +28 ft. Extrapolated: n 40; 66 / 348 ft; −3 ft |

- For the Wolfcamp C extrapolated readings, too few were scored, so the interpolated error is given as a lower bound.
- The source is `docs/validation/regional-layer-bulk-results-2026-12-02.md`.
- Every other formation in Fisher depends on filed tops, through formation_profile's surfaces.

## 2. Why there are no rock measurements, in detail

### Cores

- **USGS CRC.** The catalogue's Texas export has 56 intervals. One is in Fisher:
  - library T712, API 4215132538;
  - catalogued as NOODLE CREEK (Permian), 3,488–3,542 ft;
  - full core, with photographs; no thin sections; no analysis.

  The core can be seen at the CRC, and some cores have online images in the CRC Well Catalog. The record shows that rock exists; it is not a measurement.
- **Published analyses.** Gonzales (2022) reports core analyses for two Claytonville (Canyon Lime) wells: whole cores from APIs 4215132614 and 4215132793. It attributes the values to unpublished core reports by a third-party laboratory. They are cited here, not copied. The reports themselves are not public.
- **Flippen Limestone cores.** Henningsen (1985) studied eleven cores of the Flippen Limestone in Fisher and Jones counties. The abstract does not say where they are held, so whether those cores survive in a public repository is unknown.
- **BEG repositories.**
  - BEG runs core repositories in Austin and Midland. Its comprehensive inventories (Excel) are free on request.
  - CONTINUUM is BEG's public core and log search.
  - Neither has been queried for Fisher: bulk retention needs BEG's permission, and `MINERAL_FINDER_BEG_METADATA_ACCESS` stays unset.
  - Whether BEG holds Fisher cores is therefore unknown, not known to be absent.
- **NETL EDX.** A search for "Fisher County" Texas on 4 December 2026 returned no datasets.

### Logs

- **Images are not measurements.** Raster digitising has no validated curve family. Of the 748 listed Fisher logs, 736 can only be read by a person until a family passes the pre-registered criteria.
- **LAS are the only machine-readable logs.** The 12 LAS files (11 wells) are the only logs that could become measurements in the petrophysics tools. They cover these filed tops:

  | Unit | Wells |
  | --- | --- |
  | Strawn | 10 |
  | Coleman Junction | 9 |
  | Noodle Creek | 8 |
  | Saddle Creek | 8 |
  | Canyon | 7 |
  | Flippen | 5 |
  | San Andres | 4 |
  | Swastika | 4 |
  | Cisco, Gunsight, Dothan Sand, Breckenridge, Wolfcamp | 2 each |

  Even so, log-derived porosity is not a core measurement and would be labelled as such.
- **When TRRC holds a well's logs.** These dates come from TRRC's "Oil and Gas Well Records" and "GIS Well Logs" pages and BEG's Geophysical Log Facility page, all read on 4 December 2026.
  - TRRC has imaged the logs it receives since July 2004.
  - It has listed them monthly since July 2006.
  - Logs from September 1985 on are also held on paper (stored off-site) and on microfiche.
  - Texas has required at least one log for each new, deepened or plugged well since 1985. BEG's Geophysical Log Facility has looked after TRRC's log collection since then.
  - TRRC's page does not say that it holds logs from before September 1985.
- **Fisher wellbores by where their logs would be.** This uses the `log_era` column of `docs/welllogs/requests/fisher-wells-manifest.csv`, assigned by completion date. "With a filed top" counts a canonical unit, or an Eastern Shelf name filed in 10 or more wells.

  | Era | Wellbores | With a filed top | Where the logs would be |
  | --- | --- | --- | --- |
  | A log on TRRC's lists | 553 | 462 | Energy-Depot or TRRC imaged records |
  | Completed July 2006 or later, nothing listed | 112 | 105 | Unknown. 63 were completed in 2022–2025, and 77 have a 2020-on completion packet. Ask TRRC. |
  | Completed July 2004 – June 2006, nothing listed | 6 | 6 | TRRC imaged records (logs imaged from July 2004) |
  | Completed 1985 – June 2004 | 412 | 339 | TRRC paper and microfiche; TRRC collection at BEG's Geophysical Log Facility |
  | Completed before 1985 | 1,671 | 312 | No filing requirement. Possibly BEG (donated logs), operators, or nowhere. |
  | No completion date in Full Wellbore | 1,432 | 0 | Unknown |

### Published studies

These are cited by reference only. No values or tables are copied.

| Key | Citation | Covers |
| --- | --- | --- |
| G22 | Gonzales, A., 2022, *The Pennsylvanian Claytonville Canyon Lime Unit of West Texas*: University of Texas at Dallas, Department of Geosciences, Permian Basin Research Lab Occasional Publication 2 (per the file name at labs.utdallas.edu). | Tops picked on logs from 92 wells. Core analyses from two wells' unpublished core reports. |
| M25 | Moreland, T., Gonzales, A., and Waite, L., 2025, Morphology and depositional facies of the Pennsylvanian Claytonville (Canyon lime) field, Fisher County, Texas: *AAPG Bulletin*, v. 109, no. 3, p. 289–306, doi:10.1306/10082423092. | Bibliographic data verified against Crossref. The paper itself was not read (Datapages refused automated access). |
| H85 | Henningsen, G.R., 1985, Deposition and diagenesis of Flippen Limestone (Wolfcampian), Fisher and Jones Counties, Texas: *AAPG Bulletin*, v. 69, no. 2 (abstract; OSTI 5867198). | Eleven cores; Alkali Creek SW field. |
| AA86 | Atteiga, A., and Alonzo, D.J., 1986, Deposition, diagenesis, and porosity relationships within Noodle Creek limestone (Wolfcampian), Rough Draw field, Fisher County, Texas: *AAPG Bulletin*, v. 70, no. 3 (abstract; OSTI 7151512). | The data used are not stated in the record. |
| MB87 | Mergele, J.L., and Breyer, J.A., 1987, Geology and hydrocarbon production, Sweetwater field, Fisher and Nolan Counties, Texas: *AAPG Bulletin*, v. 71, no. 2 (abstract; OSTI 5338194). | Sweetwater field. |
| D04 | Dutton, S.P., Kim, E.M., Broadhead, R.F., Breton, C.L., Raatz, W.D., Ruppel, S.C., and Kerans, C., 2004, *Play analysis and digital portfolio of major oil reservoirs in the Permian Basin*, annual report for 14 Jan 2003 – 13 Jan 2004, U.S. DOE DE-FC26-02NT15131 (OSTI 909697). | Fisher appears in fig. 1. It appears once in Table 3 (Play 101, Ellenburger Selectively Dolomitized Ramp Carbonate) and in 10 rows of Table 15 (Play 113, Upper Pennsylvanian and Lower Permian Slope and Basinal Sandstone). Which Fisher reservoir is in which row was not checked. The play's reservoir database is BEG's RI 271 play portfolio, which has not been reproduced (permission needed). |
| B87 | Brown, L.F., Jr., Solís-Iriarte, R.F., and Johns, D.A., 1987, Regional and stratigraphic cross sections, Upper Pennsylvanian and Lower Permian strata (Virgilian and Wolfcampian Series), North-Central Texas: BEG, 27 p. plus plates. | As referenced in D04. |
| B90 | Brown, L.F., Jr., Solís-Iriarte, R.F., and Johns, D.A., 1990, Regional depositional systems tracts, paleogeography, and sequence stratigraphy, Upper Pennsylvanian and Lower Permian strata, North- and West-Central Texas: BEG Report of Investigations 197, 116 p., doi:10.23867/RI0197D. | Fisher is in its county list; 5,135 wells. Digital copy $26 at the BEG store. |

What else was looked for:
- **West Texas Geological Society.** No publication specific to Fisher was found. WTGS's *Oil & Gas Fields of West Texas* volume V (1990) and the Abilene Geological Society volumes (1976, 1983) are on AAPG Datapages; their contents were not read.
- **USGS.** Beyond the CRC record, no USGS study specific to Fisher was found in the searches made.
- **UT Dallas.** The Permian Basin Research Lab's "Fisher Co production" file was seen in a search and not read.

## 3. Formation by formation

How to read the tables:
- Units are ordered by median filed depth.
- "Listed logs" counts wells with a log on TRRC's lists whose listed interval spans the well's filed top. LAS wells are in brackets.
- "Own-field production" groups Fisher's single-county fields by the unit the field name gives. It is cumulative oil, then 2025 oil, in bbl, from the 2025 oil annual report.
- "Surface error" is formation_profile's spatially block cross-validated error for Fisher: n, P50 / P90 in ft, and median bias (surface − filed) in ft. It comes from `frontend/lib/intelligence/formation/data/surface-uncertainty.json`. Cells with n below 20 are not used by the profile.
- "Completed" counts wells whose perforated completion's field name gives the unit. It covers 2020-on packets, plus Full Wellbore segments that carry perforations.
- B87 and B90 cover the Virgilian–Wolfcampian and Upper Pennsylvanian–Lower Permian intervals of North- and West-Central Texas. They are listed against Coleman Junction and each unit whose median filed depth lies between the Coleman Junction and Canyon tops, and B90 also against Canyon. This is an assignment by interval; it does not mean the reports discuss that unit by name.
- Every unit was filed on logs or in completion records. Where no public core or log measurement exists, the cell says so.

### Units the nomenclature recognises

| Unit | Wells with a filed top | Depth P50 ft | Listed logs (LAS) | Public core | Completed | Own-field production | Surface error | Studies |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| San Andres | 87 | 775 | 55 (4) | none | 0 | no field names it | 86; 260 / 1,412; −31 | — |
| Coleman Junction | 447 | 2,636 | 219 (9) | none | 0 | no field names it | 398; 72 / 418; +13 | B87, B90 |
| Cisco | 193 | 3,310 | 96 (2) | none | 0 | 4 fields; 523,042; 0 | 32; 308 / 675; −23 | B87, B90 |
| Gunsight | 147 | 3,670 | 77 (2) | none | 0 | 1 field; 28,391; 0 | 129; 23 / 152; +3 | B87, B90 |
| Canyon | 684 | 4,455 | 254 (7) | none (analyses in unpublished reports, G22) | 31 | 76 fields; 92,475,942; 288,107 | 537; 113 / 494; −6 | G22, M25, D04 (Play 113)\*, B90 |
| Palo Pinto | 131 | 4,808 | 18 (0) | none | 11 | 9 fields; 56,785,501; 33,648 | 109; 140 / 1,209; +42 | — |
| Strawn | 327 | 5,548 | 147 (10) | none | 51 | 47 fields; 4,459,649; 20,636 | 281; 84 / 452; −7 | — |
| Cline | 14 | 5,639 | 12 (0) | none | 0 | no field names it | 14 (below 20, not used) | — |
| Ellenburger | 130 | 6,110 | 45 (1) | none | 4 | 22 fields; 7,602,575; 9,072 (plus 6 "ELLEN" fields, 184,364) | 121; 56 / 233; −5 | D04 (Play 101) |
| Caddo | 66 | 6,110 | 21 (0) | none | 0 | 7 fields; 397,951; 5,082 | 64; 61 / 345; +6 | — |
| Wolfcamp | 37 | 6,380 (P10 2,502) | 27 (2) | none | 63 (Garden City, S., multi-county) | 1 field; 18,219; 0 | 36; 347 / 2,850; −34 | — |
| Cambrian | 10 | 6,453 | 5 (1) | none | 0 | — | — | — |
| Mississippian | 28 | 6,528 | 7 (0) | none | 0 | 2 fields; 192,362; 0 | 23; 133 / 533; +21 | — |

\* D04 Play 113 lists Fisher reservoirs, but which units those rows are was not checked.

Units filed seven times or fewer: Clear Fork 7, Wichita-Albany 6, Pennsylvanian 6, Tubb 5, Wichita 3, Yates 2, Marble Falls 1, Cherry Canyon 1 (a Delaware Basin name, filed once) and Atoka 1.

### Eastern Shelf units the nomenclature does not recognise

These are counted under the bare name as filed. Variants are counted separately (see the script output).

| Filed unit | Wells with a filed top | Depth P50 ft | Listed logs (LAS) | Public core | Own-field production | Studies |
| --- | --- | --- | --- | --- | --- | --- |
| Dothan Sand | 117 | 2,775 | 77 (2) | none | DOTHAN 1 field; 1,084; 0 | B87, B90 |
| Noodle Creek | 479 | 3,238 | 225 (8) | CRC T712 (no analysis) | 16 fields; 3,654,987; 12,614 (plus NOODLE CR 1 field, 13,434) | AA86, B87, B90 |
| Flippen | 410 | 3,240 | 182 (5) | none known (H85's eleven cores: repository not stated) | 22 fields; 4,185,320; 4,620 (plus FLIPPEN SAND, LIME and LOWER: 5 fields, 697,200) | H85, B87, B90 |
| Saddle Creek | 305 | 3,250 | 182 (8) | none | no field names it | B87, B90 |
| Hope | 131 | 3,310 | 77 (1) | none | HOPE LIME UPPER 2 fields, 2,929,961, 245; HOPE LIME 2 fields, 399,951 | B87, B90 |
| Breckenridge | 151 | 3,435 | 88 (2) | none | no field names it | B87, B90 |
| Crystal Falls | 175 | 3,445 | 115 (1) | none | no field names it | B87, B90 |
| Swastika | 284 | 3,757 | 90 (4) | none | 23 fields; 21,630,977; 14,682 (plus SWASTIKA MASS and SWAS: 2 fields, 153,759) | B87, B90 |
| Gunsite (misspelling of Gunsight) | 13 | 3,810 | 0 | none | — | B87, B90 |
| Odom | 16 (plus 20 as ODOM LIME) | 5,660 | 2 (0) | none | ODOM LIME 1 field; 33,838; 169 | — |

The Eastern Shelf units have no formation_profile surface and no measured error, because the nomenclature does not recognise them (see section 6).

Fields whose name gives no unit: 21 fields, cumulative 25,302,363 bbl. Among them are FISHER COUNTY, the county regular field (12,202,453), ROYSTON (5,635,908), ESKOTA (4,484,997) and ROTAN (1,070,573).

## 4. Missing versus not acquired, and how to acquire

All prices are as published on the pages named, read on 4 December 2026. Totals depend on counts that TRRC or BEG would confirm; any total below is unit price × count and is labelled as such.

| Data | Exists publicly? | Held? | How to acquire | Published cost |
| --- | --- | --- | --- | --- |
| Logs on TRRC's lists, 2006-08 to 2026-10: 736 TIFF (3,848 MB) and 12 LAS (87.1 MB) | yes | catalogue only | A person can fetch one at a time from TRRC imaged records (Neubus; CAPTCHA, never automated). For volume, Energy-Depot; draft in `docs/welllogs/requests/fisher-county-requests.md`, manifest `fisher-manifest.csv` (748 rows). | Per TRRC's Imaged Records page (read 2 December), Public Information Act pricing applies to Energy-Depot volume downloads: staff $15/hour plus 20% overhead, programming $28.50/hour, $1 per CD or DVD (1 TAC §70.3). An itemised estimate is required above $40. Energy-Depot publishes no prices. |
| Imaged logs from July 2004 – June 2006, not on the lists | yes (TRRC Well Log profile from July 2004) | no | TRRC imaged records (a person) or Central Records | TRRC price list (below) |
| Logs filed September 1985 – June 2004: 412 wellbores completed in that window have no listed log | yes | no | **BEG Geophysical Log Facility**, which holds TRRC's log collection: TIFF scans, no LAS (glf@beg.utexas.edu). Or TRRC Central Records: paper stored off-site, and microfiche. | BEG: $10.00 per log. That would be $4,120 if BEG held exactly one log per well; the actual count is unknown until BEG's catalogue is searched. TRRC: research fee $5 per half hour (Tex. Nat. Res. Code §81.01009); oversize copies $0.25/foot self-service or $0.40/foot staff-made; microfiche and microfilm by quote from ims@rrc.texas.gov. |
| Logs of the 1,671 wellbores completed before 1985 | unknown: no filing requirement before 1985 | no | Ask BEG (donated industry logs, not all catalogued) and TRRC Central Records. Otherwise the operators. | BEG $10 per log if held |
| Completion packets (W-2/G-1 with attachments), plugging reports (W-3) and permits (W-1) from before 2020-08-31 | yes. TRRC images them from 1964 (Well Records page) or 1981 (Well Records Online page); the two pages differ. Records before 1981 are also on microfilm, microfiche or unit jackets. | Full Wellbore formation records only (1,271 wellbores); packets only from 2020-08-31 (261 wells) | TRRC imaged records (Neubus; a person, never automated) or Central Records (ims@rrc.texas.gov, by API number) | $0.10 per page; personnel $15/hour plus 20% overhead; research fee $5 per half hour; postage at cost (TRRC price list) |
| Lease production, monthly, 1993 on | yes | no | TRRC Production Data Query dump `PDQ_DSV.zip` by MFT (statewide CSV) | free; 3.48 GB as listed on 27 Nov 2026 |
| Gas annual report field tables (the 9 own gas fields; gas for O&G fields) | yes | no | TRRC MFT: 12 district files, `gsf3841` to `gsf384d` | free; 4,171 KB in total as listed on 20 Nov 2026 |
| Lease production before 1993 | not in TRRC's data sets | no | Not checked whether TRRC holds it in another form | — |
| USGS CRC core T712 (Noodle Creek, 3,488–3,542 ft) | yes | catalogue record | Visit by appointment (crc@usgs.gov; Lakewood, Colorado). Sampling under the CRC core-sampling and data-return policies. Online images for some cores. | No fee stated on the CRC home, services or policies pages |
| BEG Austin and Midland core inventories | yes (on request) | no | Request from BEG's Austin Core Research Center contact | Free (Excel). Viewing core has "nominal fees" (amount not published). |
| BEG CONTINUUM core and log metadata | public search | no | Per-well search is public. Bulk retention needs BEG's permission; draft in `docs/welllogs/requests/beg-permission-request.md`. | not published |
| BEG RI 271 play portfolio (reservoir database, GIS, play maps) | download page states no terms | no | Permission from pubsales@beg.utexas.edu (same draft) | not published |
| RI 197 and the 1987 cross sections | yes, for sale | no | BEG store | RI 197 digital $26.00. 1987 sections: price not checked. |
| Claytonville core analyses (APIs 4215132614 and 4215132793) | **no**: unpublished core reports (G22) | no | Only from the operator, by agreement | — |
| H85's eleven Flippen cores | unknown | no | Ask BEG whether its repositories hold them | — |
| Lease production queries, well by well (TRRC PDQ web) | yes | no | Never in volume (TRRC's query terms); use the dump | — |

## 5. For Cooper's approval (nothing has been done)

**TRRC MFT downloads** (bulk data, ask first). Listing pages were read on 4 December 2026.

- Production Data Query dump:
  - https://mft.rrc.texas.gov/link/1f5ddb8d-329a-4459-b7f8-177b4f5ee60d
  - `PDQ_DSV.zip`, 3.48 GB, modified 11/27/26.
  - Manual: https://www.rrc.texas.gov/media/50ypu2cg/pdq-dump-user-manual.pdf
- Gas Annual Report Field Table:
  - https://mft.rrc.texas.gov/link/2aa7edb2-bbb0-4f1b-afe9-05af2da6ab73
  - Modified 11/20/26.
  - Manual OGA100: https://www.rrc.texas.gov/media/f1sekd2u/oga100k.pdf

  | File | Size |
  | --- | --- |
  | `gsf3841` | 119.19 KB |
  | `gsf3842` | 758.46 KB |
  | `gsf3843` | 825.46 KB |
  | `gsf3844` | 1.45 MB |
  | `gsf3845` | 70.40 KB |
  | `gsf3846` | 166.24 KB |
  | `gsf3848` | 252.58 KB |
  | `gsf3849` | 128.73 KB |
  | `gsf384a` | 132.60 KB |
  | `gsf384b` | 7.99 KB |
  | `gsf384c` | 101.27 KB |
  | `gsf384d` | 123.00 KB |

  There is no `gsf3847` in the listing. Which file is District 7B was not checked.

**Drafts** (not sent):
- `docs/welllogs/requests/beg-permission-request.md`: the BEG commercial-use permission request to pubsales@beg.utexas.edu, with the Geophysical Log Facility and core-repository questions.
- `docs/welllogs/requests/fisher-county-requests.md`: the Energy-Depot quote request (manifest `fisher-manifest.csv`) and the TRRC Central Records request (manifest `fisher-wells-manifest.csv`).

**Suggested order**, cheapest first, for the most measurement per dollar:
1. The 12 LAS files.
2. BEG's free core inventories, and whether CONTINUUM lists Fisher cores.
3. The two free MFT downloads.
4. BEG scans of 1985–2004 logs for wells with Eastern Shelf tops.
5. The full TIFF set, which stays images until a curve family passes.

## 6. Defects noticed (out of scope, reported, not fixed)

- **`fieldFormation` (frontend/lib/intelligence/formation/profile.ts) rejects "CANYON SD."**
  - `normaliseFormation` classes the SD subunit as an interpretive match, while "CANYON SAND" is an alias.
  - 11 Fisher own fields named for the Canyon sand therefore get no unit, among them KEELER-WIMBERLY (CANYON SD.), the county's largest 2025 producer (85,092 bbl).
  - Consequence: formation_profile undercounts Canyon production. Read strictly, the field names give 65 Canyon fields; read loosely, 76.
- **`formations.ts` does not recognise the Eastern Shelf units.**
  - Noodle Creek (479 wells), Flippen (410), Saddle Creek (305), Swastika (284), Crystal Falls (175), Breckenridge (151), Hope (131), Dothan (117), Odom, and the misspelling GUNSITE (13).
  - Consequence: these units get no surface, no cross-validated error and no profile.
  - This was reported earlier with item 12.
- **Addendum, 4 December 2026.** Both defects were fixed afterwards at the coordinator's request (commit 8ef9fc5). The tables above are as run on 3 December and were not recomputed.
  - `fieldFormation` now reads a unit's name followed only by rock words, spelled out or abbreviated. Seven of the 11 fields resolve to the Canyon, KEELER-WIMBERLY (CANYON SD.) among them. Four stay unresolved because their names give a part of the unit: SANDY HILL, W. (CANYON SD., LO.), PAUL HUNTER (CANYON REEF B), PAUL HUNTER (UPPER CANYON SAND) and ROUND TOP (UPPER CANYON).
  - `formations.ts` now holds Noodle Creek, Saddle Creek and Flippen, each with its published position and age, and GUNSITE as a spelling of Gunsight.
  - Swastika stays unlisted: no readable published source places it. Crystal Falls, Breckenridge, Hope, Dothan and Odom were outside this fix.

## 7. Limitations

- Filed tops, field names and completion dates are as filed. The era of a well's logs is inferred from its completion date, not from any log's date. A well re-entered or deepened later may have later logs.
- A listed log whose interval spans a filed top is not proof that it carries the right curves over that top.
- Production is attributed only to single-county fields. Multi-county field totals are shown separately and never as Fisher's.
- The published studies were found by web searches. The list is not exhaustive: Datapages and SSRN refused automated access, and WTGS and Abilene Geological Society volumes were not read.
- Web pages read on 4 December 2026:
  - TRRC Data Sets Available for Download; Oil and Gas Well Records; Well Records – Online; Well Records – Price List; Well Records – GIS Well Logs; Procedures for Requesting Information; Public Information Act;
  - the two MFT listing pages;
  - USGS CRC home, services, and policies and forms;
  - BEG Austin Core Research Center and Geophysical Log Facility;
  - OSTI 909697, 5867198 and 7151512;
  - Crossref, for doi:10.1306/10082423092;
  - NETL EDX search.

  Earlier in this work: BEG play-analysis page, BEG store (RI 197), OSTI 5338194, and the UT Dallas PDF (G22).
