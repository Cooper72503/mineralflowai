/**
 * Canonical formation dictionary for Texas. The Permian Basin (Delaware Basin,
 * Central Basin Platform, Midland Basin, Northwest and Eastern shelves) from the
 * Triassic redbeds to the Precambrian, with the names operators actually file;
 * and, below it (OTHER_SETTINGS), the Gulf Coastal Plain (Rio Grande
 * embayment, San Marcos arch, Houston embayment, East Texas Basin) from the
 * Pliocene to the Triassic, the Bend Arch–Fort Worth Basin and the Anadarko
 * Basin / Texas Panhandle units that operators file statewide. Each of those
 * units cites the published usage it follows in its note.
 *
 * Grounding: the aliases, misspellings and abbreviations below come from the
 * formation names on 115,763 TRRC completion packets (W-2/G-1 formation
 * records, bulk daily files 2020-08-31 → 2026-11-29; 988,325 rows in districts
 * 08, 8A and 7C). Examples by count: WOLFCAMP 51,359; SAN ANDRES (with remarks)
 * ≈ 50,000; CLEARFORK 31,053; CASTILLE 5,388; GLORIETTA 490; SAN ANDERS 179;
 * SPRAYBERRY 115; WITCHITA ALBANY 12; BSPG1 21; RSTLR 72.
 *
 * `order` is the approximate stratigraphic position of the unit's TOP, shallow →
 * deep. Units in different facies belts that are of about the same age share
 * a band (e.g. Spraberry ≈ Clear Fork ≈ Bone Spring, all Leonardian): order is
 * an age ordering for sorting and for picking the shallowest of a combined
 * name, not a statement that one belt's unit overlies another's.
 *
 * Matching levels:
 *  - exact: the filed name is the canonical name (spacing, case, hyphens aside)
 *  - alias: an accepted other name, abbreviation, misspelling, or the name with
 *    its own lithology word ("BARNETT SHALE") — same unit, same top
 *  - interpretive: common usage that usually, but not always, denotes the unit
 *    (a system name used for its first carbonate, a sub-unit or zone inside the
 *    unit, a combined name "SPRABERRY / DEAN" → its shallowest part, a field
 *    zone name such as "1ST SLAUGHTER" → San Andres). Never treat as the top.
 *  - null: not a stratigraphic unit in this dictionary (lithology words alone,
 *    contacts, markers, unknown local names, units of other settings not listed).
 * A "BASE …" pick names the unit's base; it is returned with boundary "base".
 *
 * Filing qualifiers. TRRC formation records carry hazard and use remarks after
 * the name ("EDWARDS - H2S", "WILCOX - INJECTION/DISPOSAL", "QUEEN CITY -
 * INJECTION/DISPOSAL; POSSIBLE LOST CIR"). They are stripped from the name,
 * kept verbatim in `remark`, and recognised ones are returned as `flags`.
 *
 * Order bands: Tertiary (Gulf Coast) 10–99; Cretaceous 100–134; Jurassic
 * 134.5–139.9; Triassic 200–230; Permian 300–419; Pennsylvanian 420–440;
 * Mississippian 450–456; Devonian–Silurian 460–490; Ordovician 495–520;
 * Cambrian and older 530–540. Units of the same age in different settings share
 * a band and are linked by `equivalents`; they are never merged.
 */

export type UnitLevel = "system" | "series" | "group" | "formation" | "member" | "bench" | "composite";
export interface FormationUnit {
  canonical: string;
  order: number;
  level: UnitLevel;
  parent: string | null;
  system: string;
  /** Where the name is used. */
  setting: string;
  /** Other names for the same unit (filed spellings, abbreviations, misspellings). */
  aliases: string[];
  /** Names that usually denote this unit but not strictly. */
  interpretive?: string[];
  /** Laterally equivalent units in other facies belts (information only). */
  equivalents?: string[];
  note?: string;
}

const PB = "Permian Basin";
const u = (canonical: string, order: number, level: UnitLevel, system: string, parent: string | null, setting: string, aliases: string[] = [], extra: Partial<FormationUnit> = {}): FormationUnit =>
  ({ canonical, order, level, system, parent, setting, aliases, ...extra });

const PERMIAN_BASIN: FormationUnit[] = [
  // ── post-Permian cover ──
  u("Cretaceous", 100, "system", "Cretaceous", null, PB, ["CRETACEOUS", "CRET"], { note: "Filed as the Cretaceous cover; 'BASE CRETACEOUS' is a common base pick." }),
  u("Triassic", 200, "system", "Triassic", null, PB, ["TRIASSIC"]),
  u("Dockum Group", 205, "group", "Triassic", "Triassic", PB, ["DOCKUM", "DOCKUM GROUP"], { interpretive: ["CHINLE"] }),
  u("Tecovas", 215, "formation", "Triassic", "Dockum Group", PB, ["TECOVAS"]),
  u("Santa Rosa", 220, "formation", "Triassic", "Dockum Group", PB, ["SANTA ROSA", "SANTA ROSA SAND", "SANTA ROSA SANDSTONE", "SR"]),
  // ── Permian, Ochoan (Lopingian) ──
  u("Permian", 300, "system", "Permian", null, PB, ["PERMIAN", "PERMIAN UNDEFINED", "PERMIAN GENERAL", "PERMIAN UNDIFFERENTIATED"], { note: "System name; operators use it for the top of the Permian section or as a catch-all." }),
  u("Dewey Lake", 310, "formation", "Permian", "Permian", PB, ["DEWEY LAKE", "DEWEY LAKE REDBEDS"]),
  u("Rustler", 320, "formation", "Permian", "Permian", PB, ["RUSTLER", "RUSTLER ANHYDRITE", "RUSTLER ANYHYDRITE", "RUSTLER DOLOMITE", "RSTLR", "RUSLTER", "RUSTER", "RUSLER"]),
  u("Salado", 330, "formation", "Permian", "Permian", PB, ["SALADO", "SALADO SALT", "SALADO SALT TOP"], { interpretive: ["SALT", "TOP SALT", "SALT TOP", "TOP OF SALT", "SALT ZONE", "SALTS", "HALITE", "TOP HALITE"] }),
  u("Castile", 340, "formation", "Permian", "Permian", "Delaware Basin", ["CASTILE", "CASTILLE", "CASTILE ANHYDRITE"]),
  // ── Permian, Guadalupian: shelf (Artesia Group), margin (Capitan), basin (Delaware Mountain Group) ──
  u("Tansill", 350, "formation", "Permian", "Permian", "shelf (Artesia Group)", ["TANSILL", "TANSIL", "TANSILL DOLOMITE"]),
  u("Capitan", 351, "formation", "Permian", "Permian", "Delaware Basin margin (reef)", ["CAPITAN", "CAPITAN REEF", "CAPITAL REEF", "CAPITAN LIMESTONE"], { equivalents: ["Tansill", "Yates", "Seven Rivers", "Lamar"] }),
  u("Delaware Mountain Group", 352, "group", "Permian", "Permian", "Delaware Basin", ["DELAWARE MOUNTAIN GROUP", "DELAWARE", "DELAWARE SAND", "DELAWARE SANDS", "DMG"], { note: "Top of the group is the top of the Bell Canyon (Lamar limestone where present)." }),
  u("Lamar", 352.1, "member", "Permian", "Bell Canyon", "Delaware Basin", ["LAMAR", "LAMAR LIME", "LAMAR LIMESTONE", "LMAR"]),
  u("Bell Canyon", 352.2, "formation", "Permian", "Delaware Mountain Group", "Delaware Basin", ["BELL CANYON", "BELL CANYON SAND", "BELL CANYON SANDSTONE", "BELL", "BBCYN"], { interpretive: ["RAMSEY", "RAMSEY SAND", "OLDS"] }),
  u("Yates", 355, "formation", "Permian", "Permian", "shelf (Artesia Group)", ["YATES", "YATES SAND", "YATES SANDSTONE"]),
  u("Seven Rivers", 360, "formation", "Permian", "Permian", "shelf (Artesia Group)", ["SEVEN RIVERS", "7 RIVERS", "SEVEN RIVER", "7RIVERS"]),
  u("Queen", 365, "formation", "Permian", "Permian", "shelf (Artesia Group)", ["QUEEN", "QUEENS", "QUEEN SAND", "QUEEN SANDSTONE"]),
  u("Cherry Canyon", 365.5, "formation", "Permian", "Delaware Mountain Group", "Delaware Basin", ["CHERRY CANYON", "CHERRY CANYON SAND", "CHERRY CANYON SANDSTONE", "CHERRY"]),
  u("Grayburg", 370, "formation", "Permian", "Permian", "shelf (Artesia Group)", ["GRAYBURG", "GRAYBRUG", "GREYBURG", "GRAYBERG", "GRAYBURG DOLOMITE"]),
  u("San Andres", 380, "formation", "Permian", "Permian", "shelf and Central Basin Platform", ["SAN ANDRES", "SAN ANDERS", "SAN ADRES", "SAN ANDREAS", "SANANDRES", "SA DOLOMITE", "SAN ANDRES DOLOMITE"],
    { interpretive: ["1ST SLAUGHTER", "2ND SLAUGHTER", "3RD SLAUGHTER", "4TH SLAUGHTER", "SLAUGHTER", "LOVINGTON", "PI MARKER"], note: "Operators subdivide the San Andres locally (A–D, I–IV, P1–P4 porosity zones, the Slaughter zones of the Levelland–Slaughter trend); such names map here as interpretive with their sub-unit." }),
  u("Upper San Andres", 380.1, "member", "Permian", "San Andres", "shelf and Central Basin Platform", ["UPPER SAN ANDRES", "SAN ANDRES UPPER"]),
  u("Lower San Andres", 383, "member", "Permian", "San Andres", "shelf and Central Basin Platform", ["LOWER SAN ANDRES", "SAN ANDRES LOWER"]),
  u("Brushy Canyon", 385, "formation", "Permian", "Delaware Mountain Group", "Delaware Basin", ["BRUSHY CANYON", "BUSHY CANYON", "BRUSHY", "BRUSHY CANYON SAND", "BRUSHY CANYON SANDSTONE"]),
  // ── Permian, Leonardian ──
  u("Leonard", 389, "series", "Permian", "Permian", PB, ["LEONARD", "LEONARDIAN"], { interpretive: ["LEONARD LIME", "LEONARD SHALE", "UPPER LEONARD", "LOWER LEONARD", "LEONARD A SHALE", "LEONARD B SHALE"], note: "Series name; in the Delaware Basin often the Bone Spring/Avalon interval, on the shelves the Clear Fork–Wichita interval." }),
  u("Glorieta", 390, "formation", "Permian", "Permian", "shelf and Central Basin Platform", ["GLORIETA", "GLORIETTA", "GLOREITA", "GLORIETA SAND", "GLORIETA SANDSTONE", "GLORIETA DOLOMITE"]),
  u("San Angelo", 390.1, "formation", "Permian", "Permian", "Eastern Shelf", ["SAN ANGELO", "SAN ANGELO SAND"], { equivalents: ["Glorieta"] }),
  u("Bone Spring", 392, "formation", "Permian", "Leonard", "Delaware Basin", ["BONE SPRING", "BONE SPRINGS", "BONESPRING", "BONE SPRING LIME", "BONE SPRINGS LIME", "BONE SPRING LIMESTONE", "BONE SPRING LS", "BSPG"], { equivalents: ["Spraberry", "Clear Fork"] }),
  u("Avalon", 393, "member", "Permian", "Bone Spring", "Delaware Basin", ["AVALON", "AVALON SHALE", "AVLN", "BONE SPRING AVALON"], { interpretive: ["UPPER AVALON", "AVALON UPPER", "LOWER AVALON", "AVALON LOWER", "AVALON UPR", "AVALON LWR"] }),
  u("Spraberry", 393, "formation", "Permian", "Leonard", "Midland Basin", ["SPRABERRY", "SPRAYBERRY", "SPRABERY", "SPBRY", "SPRABERRY TREND", "SPRABERRY TREND AREA"], { equivalents: ["Bone Spring", "Clear Fork"] }),
  u("Upper Spraberry", 393.1, "member", "Permian", "Spraberry", "Midland Basin", ["UPPER SPRABERRY", "SPRABERRY UPPER", "U SPRABERRY", "UPPER SPRAYBERRY", "UPPER SPRABERRY SAND", "UPPER SPRABERRY SANDSTONE"]),
  u("Clear Fork", 395, "group", "Permian", "Leonard", "shelf and Central Basin Platform", ["CLEAR FORK", "CLEARFORK", "CLEARKFORK", "CLEARFORK GROUP", "CLEAR FORK GROUP", "CLRFK"], { equivalents: ["Spraberry", "Bone Spring", "Yeso"] }),
  u("Upper Clear Fork", 395.1, "member", "Permian", "Clear Fork", "shelf and Central Basin Platform", ["UPPER CLEAR FORK", "UPPER CLEARFORK", "CLEARFORK UPPER", "CLEAR FORK UPPER", "UPPER CLEARKFORK"]),
  u("Yeso", 395, "formation", "Permian", "Leonard", "New Mexico shelf", ["YESO"], { equivalents: ["Clear Fork"], note: "New Mexico name for the Clear Fork-equivalent interval (Paddock, Blinebry, Tubb, Drinkard)." }),
  u("Paddock", 395.2, "member", "Permian", "Yeso", "New Mexico shelf / Central Basin Platform", ["PADDOCK"], { equivalents: ["Upper Clear Fork"] }),
  u("First Bone Spring", 395, "member", "Permian", "Bone Spring", "Delaware Basin", ["1ST BONE SPRING", "FIRST BONE SPRING", "BONE SPRING 1", "BONE SPRING 1ST", "1ST BS", "1 BS", "BSPG1", "BONESPRING 1", "1ST BONE SPRINGS", "1ST BONESPRING", "FIRST BONE SPRINGS", "1ST BONE SPRING SAND", "1ST BONE SPRING SANDSTONE", "FIRST BONE SPRING SAND", "FIRST BONE SPRING SANDSTONE", "1ST BS SAND", "BONE SPRING 1ST SAND", "1ST BONE SPRINGS SANDSTONE", "1ST BONE SAND", "FIRST BONE SRING", "1BONE SPRING", "1ST BONE"], { interpretive: ["1ST BONE UPPER", "1ST BONE LOWER", "1ST BONE SPRING UPPER", "1ST BONE SPRING LOWER"] }),
  u("Middle Spraberry", 395.3, "member", "Permian", "Spraberry", "Midland Basin", ["MIDDLE SPRABERRY", "SPRABERRY MIDDLE", "SPRABERRY MID", "MIDDLE SPRABERRY SHALE"]),
  u("Blinebry", 396, "member", "Permian", "Clear Fork", "New Mexico shelf / Central Basin Platform", ["BLINEBRY"], { note: "Yeso usage; part of the upper Clear Fork interval in Texas." }),
  u("Jo Mill", 396.5, "member", "Permian", "Spraberry", "Midland Basin", ["JO MILL", "JOMILL", "JO-MILL", "JOE MILL", "JO MILLS", "JO MILL SAND", "JOMILL SAND"]),
  u("Lower Spraberry", 397, "member", "Permian", "Spraberry", "Midland Basin", ["LOWER SPRABERRY", "SPRABERRY LOWER", "L SPRABERRY", "LOWER SPRAYBERRY", "LOWER SPRABERRY SAND", "LOWER SPRABERRY SANDSTONE"]),
  u("Middle Clear Fork", 397, "member", "Permian", "Clear Fork", "shelf and Central Basin Platform", ["MIDDLE CLEAR FORK", "MIDDLE CLEARFORK", "CLEARFORK MIDDLE"]),
  u("Second Bone Spring", 397, "member", "Permian", "Bone Spring", "Delaware Basin", ["2ND BONE SPRING", "SECOND BONE SPRING", "BONE SPRING 2", "BONE SPRING 2ND", "2ND BS", "2 BS", "BSPG2", "BONESPRING 2", "2ND BONE SPRINGS", "2ND BONESPRING", "SECOND BONE SPRINGS", "2ND BONE SPRING SAND", "2ND BONE SPRING SANDSTONE", "SECOND BONE SPRING SAND", "SECOND BONE SPRING SANDSTONE", "2ND BS SAND", "2ND BONE SPRINGS SANDSTONE", "2ND BONE SAND", "SECOND BONE SPRNG", "2BONE SPRING", "BONE SPRINGS 2", "2ND BONE"], { interpretive: ["2ND BONE UPPER", "2ND BONE LOWER", "2ND BONE SPRING UPPER", "2ND BONE SPRING LOWER"] }),
  u("Tubb", 398, "member", "Permian", "Clear Fork", "shelf and Central Basin Platform", ["TUBB", "TUBBS", "TUBB SAND"], { interpretive: ["UPPER TUBB", "LOWER TUBB"] }),
  u("Lower Clear Fork", 399, "member", "Permian", "Clear Fork", "shelf and Central Basin Platform", ["LOWER CLEAR FORK", "LOWER CLEARFORK", "CLEARFORK LOWER", "CLEAR FORK LOWER"]),
  u("Third Bone Spring", 399, "member", "Permian", "Bone Spring", "Delaware Basin", ["3RD BONE SPRING", "THIRD BONE SPRING", "BONE SPRING 3", "BONE SPRING 3RD", "3RD BS", "3 BS", "BSPG3", "BONESPRING 3", "3RD BONE SPRINGS", "3RD BONESPRING", "THIRD BONE SPRINGS", "3RD BONE SPRING SAND", "3RD BONE SPRING SANDSTONE", "THIRD BONE SPRING SAND", "THIRD BONE SPRING SANDSTONE", "3RD BS SAND", "3RD BONE SPRINGS SANDSTONE", "3RD BONE SAND", "3RD BOND SPRING", "3BONE SPRING", "BONE SPRINGS 3", "THIRD BONESPRING SAND", "3RD BONE"]),
  u("Drinkard", 399.5, "member", "Permian", "Clear Fork", "New Mexico shelf / Central Basin Platform", ["DRINKARD"], { equivalents: ["Lower Clear Fork"] }),
  u("Dean", 400, "formation", "Permian", "Leonard", "Midland Basin", ["DEAN", "DEAN SAND", "DEAN SANDSTONE"]),
  u("Wichita-Albany", 401, "formation", "Permian", "Leonard", "Central Basin Platform and shelves", ["WICHITA ALBANY", "WICHITA-ALBANY", "WICHITA/ALBANY", "WITCHITA ALBANY", "WITCHITA-ALBANY", "WHICHITA ALBANY", "WICHITA ALBANY DOLOMITE"], { interpretive: ["WICHITA/WICHITA ALBANY"], equivalents: ["Dean", "Abo"] }),
  u("Wichita", 401.1, "member", "Permian", "Wichita-Albany", "Central Basin Platform and shelves", ["WICHITA", "WITCHITA", "WHICHITA"]),
  u("Abo", 401.2, "formation", "Permian", "Leonard", "Northwest Shelf / New Mexico", ["ABO", "ABO REEF", "ABO DOLOMITE"], { equivalents: ["Wichita-Albany"] }),
  u("Albany", 403, "member", "Permian", "Wichita-Albany", "Central Basin Platform and shelves", ["ALBANY"]),
  // ── Permian, Wolfcampian ──
  u("Wolfcamp", 410, "series", "Permian", "Permian", PB, ["WOLFCAMP", "WOLF CAMP", "WOLFCAMPIAN", "WFMP", "WC", "WOFCAMP", "WOLCAMP", "WOLFCAMP LIME", "WOLFCAMP FORMATION"], { interpretive: ["WOLFCAMP SHALE", "UPPER WOLFCAMP", "MIDDLE WOLFCAMP", "LOWER WOLFCAMP", "WOLFCAMP REEF"] }),
  u("Coleman Junction", 410.05, "member", "Permian", "Wolfcamp", "Eastern Shelf", ["COLEMAN JUNCTION", "COLEMAN JCT", "COLEMAN"], { note: "Uppermost Wolfcampian limestone of the Eastern Shelf." }),
  u("Wolfcamp XY", 411, "bench", "Permian", "Wolfcamp", "Delaware Basin", ["WOLFCAMP XY", "WOLFCAMP X/Y", "WFMP XY", "WC XY", "XY SAND", "WOLFCAMP X", "WOLFCAMP Y", "WOLFCAMP CLASTICS X", "WOLFCAMP CLASTICS Y", "WOLFCAMP X SAND"]),
  u("Wolfcamp A", 412, "bench", "Permian", "Wolfcamp", PB, ["WOLFCAMP A", "WFMP A", "WC A", "WC-A", "WOLFCAMP-A", "WOLFCAMP A SHALE", "WOLFCAMP A BENCH", "WOLFCAMP A LIME"]),
  u("Wolfcamp B", 414, "bench", "Permian", "Wolfcamp", PB, ["WOLFCAMP B", "WFMP B", "WC B", "WC-B", "WOLFCAMP-B", "WOLFCAMP B SHALE", "WOLFCAMP B BENCH", "WOLFCAMP B SAND"]),
  u("Wolfcamp C", 416, "bench", "Permian", "Wolfcamp", PB, ["WOLFCAMP C", "WFMP C", "WC C", "WC-C", "WOLFCAMP-C", "WOLFCAMP C SHALE", "WOLFCAMP C BENCH"]),
  u("Wolfcamp D", 418, "bench", "Permian", "Wolfcamp", PB, ["WOLFCAMP D", "WFMP D", "WC D", "WC-D", "WOLFCAMP-D", "WOLFCAMP D SHALE", "WOLFCAMP D BENCH"], { interpretive: ["CLINE", "CLINE SHALE"] }),
  u("Cline", 419, "formation", "Pennsylvanian", "Pennsylvanian", "Midland Basin", ["CLINE", "CLINE SHALE"], { equivalents: ["Wolfcamp D"], note: "Upper Pennsylvanian basinal shale of the Midland Basin; operators often call it Wolfcamp D." }),
  // ── Pennsylvanian ──
  u("Pennsylvanian", 420, "system", "Pennsylvanian", null, PB, ["PENNSYLVANIAN", "PENN", "PENNSYLVANIAN SYSTEM"], { interpretive: ["PENN REEF", "PENNSYLVANIAN REEF", "PENN LIME", "PENN SHALE", "PENNSYLVANIAN SAND", "PENN DETRITAL"] }),
  u("Cisco", 421, "formation", "Pennsylvanian", "Pennsylvanian", PB, ["CISCO", "CISCO LIME", "CISCO SAND", "CISCO SANDS", "CISCO REEF", "VIRGIL", "VIRGILIAN"]),
  u("Gunsight", 421.5, "member", "Pennsylvanian", "Cisco", "Eastern Shelf", ["GUNSIGHT", "GUNSIGHT LIME", "GUNSIGHT SAND", "GUNSITE", "GUNSITE LIME", "GUNSITE SAND"],
    { note: "'GUNSITE' is a frequent filed spelling: 581 wells file 'GUNSITE', 508 'GUNSITE LIME' and 357 'GUNSITE SAND' (W-2/G-1 packets and Full Wellbore, TRRC bulk store of 2026-12-01)." }),
  u("Canyon", 425, "formation", "Pennsylvanian", "Pennsylvanian", PB, ["CANYON", "CANYON LIME", "CANYON SAND", "CANYON REEF", "MISSOURIAN"]),
  u("Palo Pinto", 426, "member", "Pennsylvanian", "Canyon", "Eastern Shelf", ["PALO PINTO", "PALO PINTO LIME", "PALO PINTO REEF"]),
  u("Strawn", 430, "formation", "Pennsylvanian", "Pennsylvanian", PB, ["STRAWN", "STRAWN LIME", "STRAWN SAND", "STRAWN SHALE"], { interpretive: ["DES MOINES", "DESMOINESIAN"] }),
  u("Atoka", 435, "formation", "Pennsylvanian", "Pennsylvanian", PB, ["ATOKA", "ATOKA LIME", "ATOKA SHALE", "ATOKA SAND", "ATOKAN", "ATOKA CONGLOMERATE"]),
  u("Bend", 438, "group", "Pennsylvanian", "Pennsylvanian", PB, ["BEND", "BEND CONGLOMERATE", "BEND GROUP"]),
  u("Marble Falls", 438.5, "formation", "Pennsylvanian", "Bend", "Eastern Shelf / Fort Worth Basin", ["MARBLE FALLS", "MARBLE FALLS LIME"]),
  u("Morrow", 440, "formation", "Pennsylvanian", "Pennsylvanian", PB, ["MORROW", "MORROW SAND", "MORROW LIME", "MORROW CLASTICS", "MORROWAN"], { interpretive: ["UPPER MORROW", "MIDDLE MORROW", "LOWER MORROW"] }),
  // ── Mississippian ──
  u("Mississippian", 450, "system", "Mississippian", null, PB, ["MISSISSIPPIAN", "MISSISSIPPIAN LIME", "MISSISSIPPIAN LIMESTONE", "MISS", "MISS LIME", "MISSISSIPPI", "MISSISSIPPI LIME", "MISSISSIPIAN", "MISSISSPPIAN", "MISSISSIPPAN"], { note: "Operators use the system name for the Mississippian limestone top." }),
  u("Chester", 451, "formation", "Mississippian", "Mississippian", PB, ["CHESTER", "CHESTER LIME"]),
  u("Meramec", 452, "formation", "Mississippian", "Mississippian", PB, ["MERAMEC", "MERAMAC"]),
  u("Barnett", 455, "formation", "Mississippian", "Mississippian", PB, ["BARNETT", "BARNETT SHALE"], { interpretive: ["UPPER BARNETT", "LOWER BARNETT", "UPPER BARNETT SHALE", "BARNETT LOWER"] }),
  // ── Devonian ──
  u("Woodford", 460, "formation", "Devonian", "Devonian", PB, ["WOODFORD", "WOODFORD SHALE"]),
  u("Siluro-Devonian", 469.9, "composite", "Devonian", null, PB, ["SILURO-DEVONIAN", "SILURO DEVONIAN", "SILURIAN-DEVONIAN", "DEVONIAN-SILURIAN", "DEVONIAN/SILURIAN", "SILURIAN/DEVONIAN"], { note: "Combined Devonian, Silurian (Wristen) and Fusselman carbonates below the Woodford; top is the top of the Devonian where present." }),
  u("Devonian", 470, "system", "Devonian", null, PB, ["DEVONIAN", "DEVONIAN LIME", "DEVONIAN LIMESTONE", "DEVONIAN CHERT"], { interpretive: ["THIRTYONE", "THIRTY-ONE", "THIRTY ONE", "UPPER DEVONIAN", "LOWER DEVONIAN"], note: "Operators use the system name for the Devonian carbonate–chert top (Thirtyone Formation over most of the basin)." }),
  // ── Silurian ──
  u("Silurian", 480, "system", "Silurian", null, PB, ["SILURIAN"], { interpretive: ["WRISTEN", "WRISTEN GROUP"] }),
  u("Fusselman", 490, "formation", "Silurian", "Silurian", PB, ["FUSSELMAN", "FUSSLEMAN", "FUSSELMAN DOLOMITE"]),
  // ── Ordovician ──
  u("Ordovician", 495, "system", "Ordovician", null, PB, ["ORDOVICIAN"]),
  u("Montoya", 500, "formation", "Ordovician", "Ordovician", PB, ["MONTOYA", "MONTOYA DOLOMITE"]),
  u("Simpson", 510, "group", "Ordovician", "Ordovician", PB, ["SIMPSON", "SIMPSON GROUP", "SIMPSON SAND", "SIMPSON SHALE"]),
  u("McKee", 511, "member", "Ordovician", "Simpson", PB, ["MCKEE", "MCKEE SAND"]),
  u("Waddell", 512, "member", "Ordovician", "Simpson", PB, ["WADDELL", "WADDELL SAND"]),
  u("Connell", 513, "member", "Ordovician", "Simpson", PB, ["CONNELL", "CONNELL SAND"]),
  u("Ellenburger", 520, "formation", "Ordovician", "Ordovician", PB, ["ELLENBURGER", "ELLENBERGER", "ELLENBURGER DOLOMITE", "ELLENBURG", "ELLENBURGER GROUP"]),
  // ── Cambrian and basement ──
  u("Cambrian", 530, "system", "Cambrian", null, PB, ["CAMBRIAN"]),
  u("Precambrian", 540, "system", "Precambrian", null, PB, ["PRECAMBRIAN", "PRE-CAMBRIAN", "PRECAMBRIAN UNDIFFERENTIATED", "PRE CAMBRIAN"], { interpretive: ["BASEMENT", "GRANITE WASH BASEMENT"] }),
];

// ── other Texas settings ──────────────────────────────────────────────────
// Published usage followed (each unit's note names the one it rests on):
const BAKER = "Baker, E.T., Jr., 1995, Stratigraphic nomenclature and geologic sections of the Gulf Coastal Plain of Texas: U.S. Geological Survey Open-File Report 94-461, fig. 10";
const DS69E = "U.S. Geological Survey Digital Data Series DDS-69-E (2006), petroleum systems and assessment of the Cotton Valley Group and Travis Peak–Hosston Formations, East Texas Basin and Louisiana–Mississippi Salt Basins provinces";
const OFR18 = "U.S. Geological Survey Open-File Report 2018-1135, Assessment of oil and gas resources in the Upper Jurassic Haynesville and Bossier Formations, U.S. Gulf Coast, 2016";
const POWERS = "Powers, R.B., ed., 1993, Petroleum exploration plays and resource estimates, 1989, onshore United States—Region 5, West Texas and eastern New Mexico: U.S. Geological Survey Open-File Report 93-522";
const HIGLEY = "Higley, D.K., and Gaswirth, S.B., 2014, Overview (chapter 2), fig. 3, in U.S. Geological Survey Digital Data Series DDS-69-EE, Anadarko Basin Province";
const FS15 = "U.S. Geological Survey Fact Sheet 2015-3078, Assessment of undiscovered shale gas and shale oil resources in the Mississippian Barnett Shale, Bend Arch–Fort Worth Basin Province";
const GC = "Gulf Coastal Plain", SGC = "Gulf Coastal Plain, south (Rio Grande embayment)", EGC = "Gulf Coastal Plain, east (East Texas Basin, Sabine uplift)", FW = "Bend Arch–Fort Worth Basin", AN = "Anadarko Basin and Texas Panhandle";
const per = (src: string, detail = "") => `${detail}${detail ? " " : ""}Usage: ${src}.`;

// ── Eastern Shelf of the Midland Basin: Virgilian–Wolfcampian limestones filed in Fisher and nearby counties ──
// Filed names (wells, TRRC bulk store of 2026-12-01: W-2/G-1 packets 2020-08-31 → 2026-11-29 and Full Wellbore):
// SADDLE CREEK 1,328; NOODLE CREEK 947; FLIPPEN 903; FLIPPEN LIME 322; NOODLE CREEK LIME 115; CAMP COLORADO 80;
// SADDLE CRK 38; FLIPPIN 32; NOODLE CRK 22; NODDLE CREEK 9. Filings that name two of them put them in the published
// order: Noodle Creek above Saddle Creek in 279 of 281, Saddle Creek above Flippen in 257 of 267.
// Not listed: SWASTIKA (535 wells). The only readable published source, USGS Bulletin 1056-B (Wilson, Keroher and
// Hansen, 1959, index of geologic names), lists "Swastika sand" as a Pennsylvanian subsurface name without a position.
// Filings put it below the Gunsight and above the Canyon. An interpretive entry would fold it into the Cisco wherever
// any match level is accepted (discovery's formation key), so it stays an as-filed name until a source places it.
const ABILENE = "Barnes, V.E. (project director), 1972, Geologic atlas of Texas, Abilene sheet: Bureau of Economic Geology, The University of Texas at Austin, scale 1:250,000, as summarised in USGS Geolex (National Geologic Map Database)";
const BROWNWOOD = "Barnes, V.E. (project director), 1976, Geologic atlas of Texas, Brownwood sheet: Bureau of Economic Geology, scale 1:250,000, as summarised in USGS Geolex";
const BROWN69 = "Brown, L.F., Jr., 1969, Virgil and lower Wolfcamp repetitive environments and the depositional model, North-Central Texas: Bureau of Economic Geology Geological Circular 69-3, fig. 5, after Shankle, 1960, The \"Flippen\" sandstone of parts of Taylor and Callahan counties, Texas, in Geological contributions: Abilene Geological Society, p. 168–201";
const WRIGHT = "Wright, W., Depositional history of the Missourian and Virgilian succession (Upper Pennsylvanian) in the Permian Basin: Bureau of Economic Geology, The University of Texas at Austin, Permian Basin synthesis (undated; file of 2008)";
const HENNINGSEN85 = "Henningsen, G.R., 1985, Deposition and diagenesis of Flippen Limestone (Wolfcampian), Fisher and Jones Counties, Texas: AAPG Bulletin, v. 69, no. 2 (abstract)";
const ATTEIGA86 = "Atteiga, A., and Alonzo, D.J., 1986, Deposition, diagenesis, and porosity relationships within Noodle Creek limestone (Wolfcampian), Rough Draw field, Fisher County, Texas: AAPG Bulletin, v. 70, no. 3 (abstract)";
const ES = "Eastern Shelf";

const EASTERN_SHELF: FormationUnit[] = [
  u("Noodle Creek", 410.07, "member", "Permian", "Wolfcamp", ES, ["NOODLE CREEK", "NOODLE CREEK LIME", "NOODLE CREEK LIMESTONE", "NOODLE CREEK LS", "NOODLE CREEK LM", "NOODLE CRK", "NODDLE CREEK", "CAMP COLORADO", "CAMP COLORADO LIME", "CAMP COLORADO LS", "CAMP COLO LIME"],
    { note: per(`${ABILENE}; ${ATTEIGA86}`, "Subsurface name of the Camp Colorado Limestone, the basal limestone of the Moran Formation (Cisco Group), Early Permian (Wolfcampian): above the Pueblo Formation, below the Ibex ('Dothan') limestone. The outcrop name is matched as an alias.") }),
  u("Saddle Creek", 410.09, "member", "Permian", "Wolfcamp", ES, ["SADDLE CREEK", "SADDLE CRK", "SADDLE CREEK LIME", "SADDLE CREEK LIMESTONE", "SADDLE CREEK LS", "SADDLE CREEK LM"],
    { note: per(`${ABILENE}; ${BROWNWOOD}`, "Saddle Creek Limestone at the base of the Pueblo Formation (Cisco Group), on the Harpersville Formation; Early Permian (Wolfcampian) on both atlas sheets, whose age is followed here. The USGS's own Geolex entry gives Late Pennsylvanian (Virgilian).") }),
  u("Flippen", 421.05, "member", "Pennsylvanian", "Cisco", ES, ["FLIPPEN", "FLIPPIN", "FLIPPEN LIME", "FLIPPEN LIMESTONE", "FLIPPEN LS", "FLIPPEN LM", "FLIPPIN LIME"],
    { note: per(`${WRIGHT}; ${BROWN69}; ${ABILENE}; ${HENNINGSEN85}`, "Flippen Limestone: the youngest Virgilian carbonate shelf margin of the Eastern Shelf, Cisco Group (Wright). The Flippen sandstone delta of Taylor and Callahan counties is upper Harpersville Formation, below the Saddle Creek Limestone (Brown 1969 after Shankle 1960; the atlas puts the Saddle Creek on the Harpersville). Its age differs between sources: Virgilian (Wright), Wolfcampian (Henningsen 1985); the atlas gives the Harpersville Formation as Virgilian to Wolfcampian. Placed in the Cisco (Virgilian) after Wright. 'FLIPPEN SAND' is matched as a part of the unit, not its top: in the three filings that name both, the sand top is above the lime top.") }),
];

const OTHER_SETTINGS: FormationUnit[] = [
  // ── Tertiary, Gulf Coastal Plain (Baker 1995, fig. 10: youngest to oldest) ──
  u("Tertiary", 10, "system", "Tertiary", null, GC, ["TERTIARY"]),
  u("Pliocene", 15, "series", "Tertiary", "Tertiary", GC, ["PLIOCENE"]),
  u("Goliad", 16, "formation", "Tertiary", "Pliocene", GC, ["GOLIAD", "GOLIAD SAND"], { note: per(BAKER, "Goliad Sand, Pliocene.") }),
  u("Miocene", 20, "series", "Tertiary", "Tertiary", GC, ["MIOCENE"], { note: "Series name; operators file it for the top of the Miocene section (Fleming–Oakville)." }),
  u("Fleming", 21, "formation", "Tertiary", "Miocene", GC, ["FLEMING", "FLEMING FORMATION"], { note: per(BAKER, "Fleming Formation, Miocene, above the Oakville Sandstone.") }),
  u("Oakville", 22, "formation", "Tertiary", "Miocene", GC, ["OAKVILLE", "OAKVILLE SAND", "OAKVILLE SANDSTONE"], { note: per(BAKER, "Oakville Sandstone, Miocene.") }),
  u("Catahoula", 30, "formation", "Tertiary", "Tertiary", GC, ["CATAHOULA", "CATAHOULA SAND", "CATAHOULA SANDSTONE", "CATAHOULA TUFF"], { equivalents: ["Anahuac"], note: per(BAKER, "Catahoula Tuff or Sandstone, Oligocene–Miocene; the Anahuac Formation is its downdip marine equivalent in part.") }),
  u("Anahuac", 31, "formation", "Tertiary", "Tertiary", GC, ["ANAHUAC", "ANAHUAC SHALE", "ANAHUAC FORMATION"], { equivalents: ["Catahoula"], note: per(BAKER, "Anahuac Formation (informal), Oligocene(?) or Miocene, above the Frio Formation.") }),
  u("Oligocene", 32, "series", "Tertiary", "Tertiary", GC, ["OLIGOCENE"]),
  u("Frio", 33, "formation", "Tertiary", "Oligocene", GC, ["FRIO", "FRIO SAND", "FRIO SANDS", "FRIO FORMATION"], { note: per(BAKER, "Frio Formation, Oligocene. The updip Frio Clay is a different unit and is not matched here.") }),
  u("Vicksburg", 36, "formation", "Tertiary", "Oligocene", GC, ["VICKSBURG", "VICKSBURG FORMATION", "VICKSBURG GROUP", "VICKSBURG SAND"], { note: per(BAKER, "Vicksburg Formation (subsurface; informal in Texas), Oligocene, below the Frio.") }),
  u("Eocene", 40, "series", "Tertiary", "Tertiary", GC, ["EOCENE"]),
  u("Jackson Group", 41, "group", "Tertiary", "Eocene", GC, ["JACKSON", "JACKSON GROUP", "JACKSON SAND", "JACKSON SHALE"], { note: per(BAKER, "Jackson Group, Eocene, above the Claiborne Group.") }),
  u("Claiborne Group", 44, "group", "Tertiary", "Eocene", GC, ["CLAIBORNE", "CLAIBORNE GROUP"], { note: per(BAKER, "Claiborne Group: Yegua, Cook Mountain, Sparta, Weches, Queen City, Reklaw and Carrizo (central and east coastal plain).") }),
  u("Yegua", 45, "formation", "Tertiary", "Claiborne Group", GC, ["YEGUA", "YEGUA SAND", "YEGUA FORMATION"], { note: per(BAKER, "Yegua Formation, uppermost Claiborne.") }),
  u("Cook Mountain", 46, "formation", "Tertiary", "Claiborne Group", GC, ["COOK MOUNTAIN", "COOK MTN", "COOK MOUNTAIN SHALE", "COOK MOUNTAIN FORMATION"], { note: per(BAKER, "Cook Mountain Formation, Claiborne Group. The Eastern Shelf 'Cook sand' is a different unit.") }),
  u("Sparta", 47, "formation", "Tertiary", "Claiborne Group", GC, ["SPARTA", "SPARTA SAND"], { note: per(BAKER, "Sparta Sand, Claiborne Group.") }),
  u("Weches", 48, "formation", "Tertiary", "Claiborne Group", GC, ["WECHES", "WECHES FORMATION"], { note: per(BAKER, "Weches Formation, Claiborne Group.") }),
  u("Queen City", 49, "formation", "Tertiary", "Claiborne Group", GC, ["QUEEN CITY", "QUEEN CITY SAND"], { note: per(BAKER, "Queen City Sand, Claiborne Group. Not the Permian Queen Formation.") }),
  u("Reklaw", 50, "formation", "Tertiary", "Claiborne Group", GC, ["REKLAW", "RECKLAW", "REKLAW SHALE", "REKLAW FORMATION"], { note: per(BAKER, "Reklaw Formation, Claiborne Group.") }),
  u("Carrizo", 51, "formation", "Tertiary", "Claiborne Group", GC, ["CARRIZO", "CARRIZO SAND", "CARIZZO", "CARRZIO"], { note: per(BAKER, "Carrizo Sand, basal Claiborne Group.") }),
  u("Wilcox Group", 55, "group", "Tertiary", "Tertiary", GC, ["WILCOX", "WILCOX GROUP", "WILCOX SAND", "WILCOX SANDS", "WILCOX FORMATION"], { note: per(BAKER, "Wilcox Group, Paleocene–Eocene (Calvert Bluff, Simsboro, Hooper; Indio Formation in the south).") }),
  u("Paleocene", 58, "series", "Tertiary", "Tertiary", GC, ["PALEOCENE"]),
  u("Midway Group", 60, "group", "Tertiary", "Paleocene", GC, ["MIDWAY", "MIDWAY GROUP", "MIDWAY SHALE"], { note: per(BAKER, "Midway Group, Paleocene, on the Cretaceous.") }),
  // ── Upper Cretaceous (Gulfian), Gulf Coastal Plain ──
  u("Navarro Group", 101, "group", "Cretaceous", "Cretaceous", GC, ["NAVARRO", "NAVARRO GROUP", "NAVARRO SHALE", "NEVARRO"], { note: per(BAKER, "Navarro Group: Escondido and Olmos Formations (south), Kemp Clay, Corsicana Marl, Nacatoch Sand and Neylandville Marl (east).") }),
  u("Escondido", 101.1, "formation", "Cretaceous", "Navarro Group", SGC, ["ESCONDIDO", "ESCONDITO", "ESCONDIDO SAND", "ESCONDIDO FORMATION"], { note: per(BAKER, "Escondido Formation, Navarro Group, above the Olmos (south coastal plain). 'ESCONDITO' is a frequent filed spelling.") }),
  u("Nacatoch", 101.3, "formation", "Cretaceous", "Navarro Group", EGC, ["NACATOCH", "NACATOCH SAND"], { note: per(BAKER, "Nacatoch Sand, Navarro Group (central and east coastal plain).") }),
  u("Olmos", 101.4, "formation", "Cretaceous", "Navarro Group", SGC, ["OLMOS", "OLMOS SAND", "OLMOS FORMATION"], { note: per(BAKER, "Olmos Formation, Navarro Group (south and central coastal plain), above the Taylor Group.") }),
  u("Taylor Group", 105, "group", "Cretaceous", "Cretaceous", GC, ["TAYLOR", "TAYLOR GROUP", "TAYLOR MARL", "TAYLOR SHALE"], { note: per(BAKER, "Taylor Group ('Taylor Marl'): San Miguel Formation and Anacacho Limestone (south), Pecan Gap Chalk, Wolfe City Sand and Annona Chalk (east).") }),
  u("San Miguel", 105.1, "formation", "Cretaceous", "Taylor Group", SGC, ["SAN MIGUEL", "SAN MIGUEL SAND", "SAN MIGUEL FORMATION", "SNML"], { note: per(BAKER, "San Miguel Formation, Taylor Group (south coastal plain).") }),
  u("Pecan Gap", 105.2, "formation", "Cretaceous", "Taylor Group", EGC, ["PECAN GAP", "PECAN GAP CHALK"], { note: per(BAKER, "Pecan Gap Chalk, Taylor Group (central and east coastal plain).") }),
  u("Annona", 105.3, "formation", "Cretaceous", "Taylor Group", EGC, ["ANNONA", "ANNONA CHALK"], { note: per(BAKER, "Annona Chalk, Taylor Group (east coastal plain).") }),
  u("Wolfe City", 105.4, "formation", "Cretaceous", "Taylor Group", EGC, ["WOLFE CITY", "WOLFE CITY SAND"], { note: per(BAKER, "Wolfe City Sand, Taylor Group (central and east coastal plain).") }),
  u("Anacacho", 105.5, "formation", "Cretaceous", "Taylor Group", SGC, ["ANACACHO", "ANACACHO LIME", "ANACACHO LIMESTONE", "ANCC", "ANAC"], { note: per(BAKER, "Anacacho Limestone, lower Taylor (south and central coastal plain), above the Austin Group.") }),
  u("Austin Chalk", 110, "group", "Cretaceous", "Cretaceous", GC, ["AUSTIN CHALK", "AUSTIN", "AUSTIN GROUP", "AUSTIN CHALK GROUP", "AUSTIN LIME", "ASTN"], { note: per(BAKER, "Austin Group (the Austin Chalk of operators); in the east coastal plain it includes the Gober Chalk, Brownstown Marl, Blossom Sand, Bonham Marl and Ector Tongue.") }),
  u("Blossom", 110.3, "member", "Cretaceous", "Austin Chalk", EGC, ["BLOSSOM", "BLOSSOM SAND", "BLOSSUM"], { note: per(BAKER, "Blossom Sand, Austin Group (east coastal plain).") }),
  u("Eagle Ford", 115, "group", "Cretaceous", "Cretaceous", GC, ["EAGLE FORD", "EAGLEFORD", "EAGLE FORD SHALE", "EAGLEFORD SHALE", "EAGLE FORD GROUP", "EAGLE FORD FORMATION", "EGFD"], { note: per(BAKER, "Eagle Ford Shale (group in later usage), below the Austin Group; includes the Sub-Clarksville Sand in the east.") }),
  u("Sub-Clarksville", 115.5, "member", "Cretaceous", "Eagle Ford", EGC, ["SUB-CLARKSVILLE", "SUB CLARKSVILLE", "SUBCLARKSVILLE", "SUB-CLARKSVILLE SAND", "SUB CLARKSVILLE SAND", "SUB-CLARKSVILLE SD"], { note: per(BAKER, "Sub-Clarksville Sand, Eagle Ford (east coastal plain).") }),
  u("Woodbine", 118, "group", "Cretaceous", "Cretaceous", EGC, ["WOODBINE", "WOODBINE SAND", "WOODBINE GROUP"], { note: per(BAKER, "Woodbine Sand, below the Eagle Ford (central and east coastal plain).") }),
  // ── Lower Cretaceous (Comanchean and Coahuilan) ──
  u("Washita Group", 120, "group", "Cretaceous", "Cretaceous", GC, ["WASHITA", "WASHITA GROUP"], { note: per(BAKER, "Washita Group: Buda Limestone, Del Rio Clay (Grayson Marl in the east), Georgetown Limestone.") }),
  u("Buda", 120.1, "formation", "Cretaceous", "Washita Group", GC, ["BUDA", "BUDA LIME", "BUDA LIMESTONE"], { note: per(BAKER, "Buda Limestone, Washita Group.") }),
  u("Del Rio", 120.2, "formation", "Cretaceous", "Washita Group", GC, ["DEL RIO", "DEL RIO CLAY", "DEL RIO SHALE"], { note: per(BAKER, "Del Rio Clay, Washita Group (south and central coastal plain).") }),
  u("Georgetown", 120.4, "formation", "Cretaceous", "Washita Group", GC, ["GEORGETOWN", "GEORGETOWN LIME", "GEORGETOWN LIMESTONE"], { note: per(BAKER, "Georgetown Limestone, Washita Group.") }),
  u("Fredericksburg Group", 125, "group", "Cretaceous", "Cretaceous", GC, ["FREDERICKSBURG", "FREDERICKSBURG GROUP", "FREDERICKSBURG LIME"], { note: per(BAKER, "Fredericksburg Group: Edwards Limestone (Edwards Group in the south and central coastal plain), Comanche Peak Limestone, Goodland Limestone, Walnut Formation.") }),
  u("Edwards", 125.1, "formation", "Cretaceous", "Fredericksburg Group", GC, ["EDWARDS", "EDWARDS LIME", "EDWARDS LIMESTONE", "EDWARDS GROUP", "EDWARDS REEF", "EDWARDS FORMATION"], { equivalents: ["Goodland"], note: per(BAKER, "Edwards Limestone of the Fredericksburg Group (Edwards Group of Rose, 1972, in the south and central coastal plain).") }),
  u("Goodland", 125.1, "formation", "Cretaceous", "Fredericksburg Group", EGC, ["GOODLAND", "GOODLAND LIME", "GOODLAND LIMESTONE"], { equivalents: ["Edwards"], note: per(BAKER, "Goodland Limestone, Fredericksburg Group (east coastal plain), at the Edwards level.") }),
  u("Trinity Group", 130, "group", "Cretaceous", "Cretaceous", GC, ["TRINITY", "TRINITY GROUP", "TRINITY SAND", "TRINITY SANDS"], { note: per(BAKER, "Trinity Group: Paluxy Sand, Glen Rose Limestone (Mooringsport, Ferry Lake Anhydrite, Rodessa in the east), Hensell Shale Member, Pearsall Formation. The basal Cretaceous 'Trinity sand' of the Permian Basin carries the same group name.") }),
  u("Paluxy", 130.1, "formation", "Cretaceous", "Trinity Group", EGC, ["PALUXY", "PALUXY SAND"], { note: per(BAKER, "Paluxy Sand, Trinity Group (central and east coastal plain).") }),
  u("Glen Rose", 130.3, "formation", "Cretaceous", "Trinity Group", GC, ["GLEN ROSE", "GLENROSE", "GLEN ROSE LIME", "GLEN ROSE LIMESTONE"], { note: per(BAKER, "Glen Rose Limestone, Trinity Group; in the east it comprises the Mooringsport Formation, Ferry Lake Anhydrite and Rodessa Formation.") }),
  u("Mooringsport", 130.4, "member", "Cretaceous", "Glen Rose", EGC, ["MOORINGSPORT"], { note: per(BAKER, "Mooringsport Formation of the Glen Rose (east coastal plain).") }),
  u("Ferry Lake", 130.5, "member", "Cretaceous", "Glen Rose", EGC, ["FERRY LAKE", "FERRY LAKE ANHYDRITE"], { interpretive: ["MASSIVE ANHYDRITE"], note: per(BAKER, "Ferry Lake Anhydrite of the Glen Rose (east coastal plain). 'Massive Anhydrite' is the operators' name for it in East Texas filings; matched interpretively.") }),
  u("Rodessa", 130.6, "member", "Cretaceous", "Glen Rose", EGC, ["RODESSA", "RODESSA LIME", "RODESSA FORMATION"], { note: per(BAKER, "Rodessa Formation, basal Glen Rose (east coastal plain).") }),
  u("Pearsall", 131, "formation", "Cretaceous", "Trinity Group", GC, ["PEARSALL", "PEARSALL SHALE", "PEARSALL FORMATION"], { note: per(BAKER, "Pearsall Formation, Trinity Group: Cow Creek Limestone Member (James Limestone Member in the east) over the Pine Island Shale Member.") }),
  u("James", 131.1, "member", "Cretaceous", "Pearsall", EGC, ["JAMES", "JAMES LIME", "JAMES LIMESTONE"], { equivalents: ["Cow Creek"], note: per(BAKER, "James Limestone Member (informal) of the Pearsall Formation, east coastal plain.") }),
  u("Cow Creek", 131.1, "member", "Cretaceous", "Pearsall", SGC, ["COW CREEK", "COW CREEK LIME", "COW CREEK LIMESTONE"], { equivalents: ["James"], note: per(BAKER, "Cow Creek Limestone Member of the Pearsall Formation, south and central coastal plain.") }),
  u("Pine Island", 131.3, "member", "Cretaceous", "Pearsall", GC, ["PINE ISLAND", "PINE ISLAND SHALE"], { note: per(BAKER, "Pine Island Shale Member, basal Pearsall Formation.") }),
  u("Sligo", 132, "formation", "Cretaceous", "Cretaceous", GC, ["SLIGO", "SLIGO LIME", "SLIGO LIMESTONE", "SLIGO FORMATION"], { equivalents: ["Pettet"], note: per(BAKER, "Sligo Formation, Coahuilan, below the Pearsall; called 'Sligo (Pettet) Formation' in the east coastal plain.") }),
  u("Pettet", 132, "formation", "Cretaceous", "Cretaceous", EGC, ["PETTET", "PETTIT", "PETTET LIME", "PETTIT LIME"], { equivalents: ["Sligo"], note: per(BAKER, "Pettet: the East Texas name of the Sligo Formation ('Sligo (Pettet) Formation'); 'PETTIT' is the common filed spelling. Kept as its own unit, equivalent to the Sligo.") }),
  u("Hosston", 133, "formation", "Cretaceous", "Cretaceous", GC, ["HOSSTON", "HOSSTON SAND", "HOSSTON FORMATION"], { equivalents: ["Travis Peak"], note: per(`${BAKER}; ${DS69E}`, "Hosston Formation, Coahuilan; correlative with the Travis Peak Formation of East Texas.") }),
  u("Travis Peak", 133, "formation", "Cretaceous", "Cretaceous", EGC, ["TRAVIS PEAK", "TRAVIS PEAK SAND", "TRAVIS PEAK FORMATION"], { equivalents: ["Hosston"], note: per(DS69E, "Travis Peak Formation of East Texas, correlative with the Hosston Formation; kept as its own unit.") }),
  // ── Jurassic and Triassic, Gulf Coast ──
  u("Jurassic", 134.5, "system", "Jurassic", null, GC, ["JURASSIC"]),
  u("Cotton Valley Group", 135, "group", "Jurassic", "Jurassic", EGC, ["COTTON VALLEY", "COTTON VALLEY GROUP", "COTTON VALLEY SAND", "COTTON VALLEY SANDS"], { note: per(`${BAKER}; ${DS69E}`, "Cotton Valley Group (Schuler and Bossier Formations), Upper Jurassic to lowermost Cretaceous. The operators' 'Cotton Valley lime' is not this group's sandstone and is not matched.") }),
  u("Schuler", 135.1, "formation", "Jurassic", "Cotton Valley Group", EGC, ["SCHULER"], { note: per(BAKER, "Schuler Formation, Cotton Valley Group.") }),
  u("Bossier", 136, "formation", "Jurassic", "Cotton Valley Group", EGC, ["BOSSIER", "BOSSIER SHALE", "BOSSIER FORMATION"], { note: per(`${BAKER}; ${DS69E}; ${OFR18}`, "Bossier Formation (Bossier Shale), Upper Jurassic, Cotton Valley Group.") }),
  u("Haynesville", 137, "formation", "Jurassic", "Jurassic", EGC, ["HAYNESVILLE", "HAYNESVILLE SHALE", "HAYNESVILLE LIME", "HAYNESVILLE FORMATION"], { note: per(OFR18, "Haynesville Formation, Upper Jurassic, below the Bossier and above the Smackover (the filed tops agree).") }),
  u("Buckner", 137.5, "formation", "Jurassic", "Jurassic", EGC, ["BUCKNER", "BUCKNER ANHYDRITE"], { note: per(BAKER, "Buckner Formation, Upper Jurassic, above the Smackover.") }),
  u("Smackover", 138, "formation", "Jurassic", "Jurassic", GC, ["SMACKOVER", "SMACKOVER LIME", "SMACKOVER LIMESTONE"], { note: per(BAKER, "Smackover Formation, Upper Jurassic.") }),
  u("Norphlet", 138.5, "formation", "Jurassic", "Jurassic", GC, ["NORPHLET", "NORPHLET SAND"], { note: per(BAKER, "Norphlet Formation, Upper Jurassic.") }),
  u("Louann Salt", 139, "formation", "Jurassic", "Jurassic", GC, ["LOUANN", "LOUANN SALT"], { note: per(BAKER, "Louann Salt, Middle Jurassic.") }),
  u("Eagle Mills", 225, "formation", "Triassic", "Triassic", GC, ["EAGLE MILLS", "EAGLE MILLS FORMATION"], { note: per(BAKER, "Eagle Mills Formation, Upper Triassic, below the Gulf Coast Jurassic.") }),
  // ── Bend Arch–Fort Worth Basin and Anadarko Basin / Panhandle ──
  u("Brown Dolomite", 410.01, "formation", "Permian", "Wolfcamp", AN, ["BROWN DOLOMITE", "BROWN DOLO", "BROWN DOL"], { note: per(POWERS, "Brown Dolomite, Wolfcampian, above the Wolfcamp limestone (Palo Duro Basin column, M.E. Henry).") }),
  u("Council Grove Group", 410.1, "group", "Permian", "Wolfcamp", AN, ["COUNCIL GROVE", "COUNCIL GROVE GROUP"], { equivalents: ["Wolfcamp"], note: per(HIGLEY, "Council Grove Group, Wolfcampian.") }),
  u("Douglas Group", 421.2, "group", "Pennsylvanian", "Pennsylvanian", AN, ["DOUGLAS", "DOUGLAS GROUP", "DOUGLAS SAND"], { equivalents: ["Cisco"], note: per(HIGLEY, "Douglas Group, Virgilian.") }),
  u("Lansing Group", 425.01, "group", "Pennsylvanian", "Pennsylvanian", AN, ["LANSING", "LANSING GROUP"], { equivalents: ["Canyon"], note: per(HIGLEY, "Lansing Group, Missourian, above the Kansas City Group.") }),
  u("Kansas City Group", 425.05, "group", "Pennsylvanian", "Pennsylvanian", AN, ["KANSAS CITY", "KANSAS CITY GROUP", "KANSAS CITY LIME", "KANSAS CITY LIMESTONE"], { equivalents: ["Canyon"], note: per(HIGLEY, "Kansas City Group, Missourian.") }),
  u("Marmaton Group", 430.05, "group", "Pennsylvanian", "Pennsylvanian", AN, ["MARMATON", "MARMATON GROUP", "MARMATON LIME"], { equivalents: ["Strawn"], note: per(HIGLEY, "Marmaton Group, Desmoinesian, above the Cherokee Group.") }),
  u("Cherokee Group", 430.3, "group", "Pennsylvanian", "Pennsylvanian", AN, ["CHEROKEE", "CHEROKEE GROUP", "CHEROKEE SHALE"], { equivalents: ["Strawn"], note: per(HIGLEY, "Cherokee Group, Desmoinesian.") }),
  u("Caddo", 431, "formation", "Pennsylvanian", "Pennsylvanian", FW, ["CADDO", "CADDO LIME", "CADDO LIMESTONE", "CADOO", "CADDO REEF"], { note: per(POWERS, "Caddo Limestone, Desmoinesian, above the Bend Group (Bend Arch–Fort Worth Basin column, M.M. Ball); filed below the Strawn top.") }),
  u("Forestburg", 455.5, "member", "Mississippian", "Barnett", FW, ["FORESTBURG", "FORESTBURG LIME", "FORESTBURG LIMESTONE", "FORESTBERG"], { note: per(FS15, "Forestburg limestone: where present it divides the Barnett Shale into upper and lower units.") }),
  u("Chappel", 456, "formation", "Mississippian", "Mississippian", FW, ["CHAPPEL", "CHAPPEL LIME", "CHAPPEL LIMESTONE", "CHAPPEL REEF"], { note: per(POWERS, "Chappel Limestone, Mississippian, below the Barnett Shale (Bend Arch–Fort Worth Basin column).") }),
  u("Hunton Group", 469.95, "group", "Devonian", null, AN, ["HUNTON", "HUNTON GROUP", "HUNTON LIME"], { equivalents: ["Siluro-Devonian"], note: per(HIGLEY, "Hunton Group, Silurian–Devonian.") }),
  u("Viola", 500, "group", "Ordovician", "Ordovician", `${AN}; ${FW}`, ["VIOLA", "VIOLA LIME", "VIOLA LIMESTONE", "VIOLA GROUP", "VIOLA FORMATION"], { equivalents: ["Montoya"], note: per(`${HIGLEY}; ${FS15}`, "Viola Group (Viola Formation), Upper Ordovician; the Fort Worth Basin's Viola–Simpson below the Barnett.") }),
  u("Arbuckle Group", 520, "group", "Ordovician", "Ordovician", AN, ["ARBUCKLE", "ARBUCKLE GROUP", "ARBUCKLE DOLOMITE"], { equivalents: ["Ellenburger"], note: per(HIGLEY, "Arbuckle Group, Cambrian–Ordovician.") }),
];

/** Field-zone names inside a Permian unit, located by the filed tops themselves (bulk completion packets). */
const ZONES: { unit: string; names: string[]; basis: string }[] = [
  { unit: "San Andres", names: ["HOLT"], basis: "'HOLT' is filed in Ector, Winkler, Andrews and Crane counties; in the bulk completion packets the next filed top above it is the San Andres in 616 of 945 filings and the next below is the Glorieta in 438, so it lies within the San Andres. No published definition was read; interpretive only." },
  { unit: "Delaware Mountain Group", names: ["RED BLUFF", "DELAWARE CONSOLIDATED", "DELAWARE CONSOLIDATED GAS"], basis: "Field names filed as formations in Loving and Reeves counties; in the bulk completion packets they sit between the Bell Canyon and Cherry Canyon tops, inside the Delaware Mountain Group. Interpretive only." },
];
for (const z of ZONES) { const p = PERMIAN_BASIN.find(f => f.canonical === z.unit)!; p.interpretive = [...(p.interpretive ?? []), ...z.names]; p.note = [p.note, `Zone names ${z.names.join(", ")}: ${z.basis}`].filter(Boolean).join(" "); }

export const FORMATIONS: FormationUnit[] = [...PERMIAN_BASIN, ...EASTERN_SHELF, ...OTHER_SETTINGS];

// Sub-units of the Bone Spring and Spraberry that are themselves named members get their parent's unit order;
// everything else is looked up through the tables below.
const BY_CANONICAL = new Map(FORMATIONS.map(f => [f.canonical, f]));
export const formationUnit = (canonical: string): FormationUnit | null => BY_CANONICAL.get(canonical) ?? null;

/** Compact key: letters and digits only. "CLEAR FORK" ≡ "CLEARFORK" ≡ "Clear-Fork". */
const key = (s: string) => s.toUpperCase().replace(/\bFIRST\b/g, "1ST").replace(/\bSECOND\b/g, "2ND").replace(/\bTHIRD\b/g, "3RD").replace(/[^A-Z0-9]/g, "");

const EXACT = new Map<string, FormationUnit>(), ALIAS = new Map<string, FormationUnit>(), INTERP = new Map<string, FormationUnit>();
for (const f of FORMATIONS) {
  EXACT.set(key(f.canonical), f);
  for (const a of f.aliases) if (!EXACT.has(key(a)) && !ALIAS.has(key(a))) ALIAS.set(key(a), f);
}
for (const f of FORMATIONS) for (const a of f.interpretive ?? []) if (!EXACT.has(key(a)) && !ALIAS.has(key(a)) && !INTERP.has(key(a))) INTERP.set(key(a), f);

/** Words that describe lithology or a zone inside a unit, not a different unit. */
const LITHO = new Set(["SAND", "SANDS", "SANDSTONE", "SS", "SD", "SNDR", "SHALE", "SH", "LIME", "LIMESTONE", "LS", "LM", "CARBONATE", "CARB", "DOLOMITE", "DOLO", "DOL", "REEF", "CONGLOMERATE", "CONGL", "CHERT", "POROSITY", "PAY", "ZONE", "MARKER", "MKR", "CLEAN", "CLASTICS", "CLASTIC", "ANHYDRITE", "ANHY", "SALT", "DETRITAL", "BENCH", "INTERVAL", "MAIN", "MBR", "MEMBER", "FORMATION", "FM", "FMN", "GROUP", "GRP", "PHANTOM"]);
/** Qualifiers that name a part of a unit. */
const PART = new Set(["UPPER", "LOWER", "MIDDLE", "MID", "UP", "UPR", "LO", "LWR", "LOW", "L", "U", "M", "A", "B", "C", "D", "E", "F", "I", "II", "III", "IV", "V", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "P1", "P2", "P3", "P4", "P5"]);
/** Filed names that are not stratigraphic units (contacts, markers, unknowns) or lithology words alone. */
const NOT_UNITS = /^(N\/?A|NONE|UNKNOWN|ZONE|MULTIPAY|PROBLEM ZONE|GAS\/OIL CONTACT|GOC|OWC|POWC|MFS|FIELD PENETRATION POINT|LIME|SHALE|SAND|DOLOMITE|ANHYDRITE|ANHY|LIMESTONE|REEF|CONGLOMERATE|RED ?BEDS?|REDBEDS?|LIME & SHALE|SHALE & LIME|ANHYDRITE & (LIME|SALT)|LIME & ANHYDRITE|ANHY & (SALT|LIME)|SH, .*)$/;
/**
 * Names that contain a listed unit's word but denote a different unit, which this dictionary does not hold:
 * the Bend Arch "Village Bend"; the East Texas "Cotton Valley lime" (a limestone below the Bossier, not the
 * Cotton Valley Group's sandstones); the updip Gulf Coast "Frio Clay".
 */
const OTHER_UNITS = new Set(["VILLAGEBEND", "COTTONVALLEYLIME", "COTTONVALLEYLIMESTONE", "FRIOCLAY"]);

export type MatchLevel = "exact" | "alias" | "interpretive";

/** Hazard and use qualifiers TRRC formation records carry after the name, recognised in the remark. */
export type FilingFlag = "h2s" | "corrosive" | "disposal" | "injection" | "lost_circulation" | "overpressure" | "water_flow" | "high_flows" | "co2_flood" | "co2" | "usable_quality_water" | "inert_gas" | "gau_protection";
const FLAG_RULES: [FilingFlag, RegExp][] = [
  ["h2s", /\bH2S\b/], ["corrosive", /\bCORRO/], ["disposal", /\bDISPO/], ["injection", /\bINJEC/], ["lost_circulation", /\bLOST\b/],
  ["overpressure", /OVER ?PRESSURE|HIGH PRESSURE|\bPRESSURED\b|GEO ?PRESSURE/], ["water_flow", /WATER ?FLOW/], ["high_flows", /HIGH FLO|HIGH FLUID|POSSIBLE FLOW/],
  ["co2_flood", /\bCO2 FLO/], ["co2", /\bCO2\b/], ["usable_quality_water", /USABLE QUALITY/], ["inert_gas", /INERT GAS/], ["gau_protection", /\bGAU\b/],
];
/** Flags named by a filing remark ("INJECTION/DISPOSAL; POSSIBLE LOST CIR" → disposal, injection, lost_circulation). Truncated fragments ("H", "CO") are not guessed. */
export function filingFlags(remark: string | null | undefined): FilingFlag[] {
  if (!remark) return [];
  const r = remark.toUpperCase(), out = FLAG_RULES.filter(([, re]) => re.test(r)).map(([f]) => f);
  return out.includes("co2_flood") ? out.filter(f => f !== "co2") : out;
}
export interface FormationMatch {
  filed: string;
  /** The name after removing remarks, top/base words and punctuation. */
  name: string;
  canonical: string | null;
  match: MatchLevel | null;
  /** A "BASE …" pick names the unit's base, not its top. */
  boundary: "top" | "base";
  /** Operator remark after the name (" - HIGH PRESSURE, H2S"), if any, verbatim. */
  remark: string | null;
  /** Qualifiers recognised in the remark (H2S, disposal, injection, lost circulation …); the name is matched without them. */
  flags: FilingFlag[];
  /** Sub-unit inside the canonical unit ("A", "P1", "UPPER", "1ST SLAUGHTER"), when the name names one. */
  subunit: string | null;
  /** For combined names ("SPRABERRY / DEAN"): every recognised part, shallowest first. */
  parts: string[] | null;
  /** True when matched by spelling distance (a misspelling not in the alias table). */
  fuzzy: boolean;
  order: number | null;
}

const WEAKER: Record<MatchLevel, MatchLevel> = { exact: "alias", alias: "alias", interpretive: "interpretive" };

function lookup(core: string): { unit: FormationUnit; match: MatchLevel } | null {
  const k = key(core);
  if (!k || OTHER_UNITS.has(k)) return null;
  const e = EXACT.get(k); if (e) return { unit: e, match: "exact" };
  const a = ALIAS.get(k); if (a) return { unit: a, match: "alias" };
  const i = INTERP.get(k); if (i) return { unit: i, match: "interpretive" };
  return null;
}

/** Damerau–Levenshtein (optimal string alignment) distance, early exit above `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

function fuzzy(core: string, limit = 2): FormationUnit | null {
  const k = key(core);
  if (k.length < 5 || OTHER_UNITS.has(k)) return null;
  const max = Math.min(limit, k.length >= 9 ? 2 : 1);
  let best: { unit: FormationUnit; d: number } | null = null, tie = false;
  for (const [cand, unit] of [...EXACT, ...ALIAS]) {
    if (cand.length < 5) continue;
    const d = distance(k, cand, max);
    if (d > max) continue;
    if (!best || d < best.d) { best = { unit, d }; tie = false; }
    else if (d === best.d && best.unit !== unit) tie = true;
  }
  return best && !tie ? best.unit : null;
}

const ORDINAL: Record<string, string> = { FIRST: "1ST", SECOND: "2ND", THIRD: "3RD", FOURTH: "4TH" };

/** Resolve one name (no combinations): exact/alias/interpretive, then sub-unit qualifiers, lithology words, parentheses, spelling. */
function resolve(core: string): { unit: FormationUnit; match: MatchLevel; subunit: string | null; fuzzy: boolean } | null {
  if (OTHER_UNITS.has(key(core))) return null;
  const direct = lookup(core);
  if (direct) return { ...direct, subunit: null, fuzzy: false };
  // Parenthetical: "YATES (SMITH SAND)", "PHANTOM (WOLFCAMP)", "PRECAMBRIAN (UNDIFFERENTIATED)".
  const paren = core.match(/^(.*?)\s*\(([^)]*)\)\s*(.*)$/);
  if (paren) {
    const outside = `${paren[1]} ${paren[3]}`.trim(), inside = paren[2].trim();
    const benign = /^(UNDIFFERENTIATED|UNDIFF|UNDEFINED|GENERAL|TREND AREA)$/.test(inside);
    const o = outside ? resolve(outside) : null;
    const i = inside && !benign ? resolve(inside) : null;
    // TRRC's own convention is "NAME (RESERVOIR)": when the outside word resolves to a unit of another system than the
    // parenthesis ("TAYLOR (STRAWN)", "TRINITY (STRAWN)"), the outside is a local name and the parenthesis the unit.
    if (o && i && !i.fuzzy && o.unit.system !== i.unit.system) return { ...i, match: "interpretive", subunit: outside };
    if (o) return { ...o, match: benign ? o.match : WEAKER[o.match], subunit: benign ? o.subunit : o.subunit ?? inside };
    if (i) return { ...i, match: "interpretive", subunit: outside || null };
  }
  const words = core.split(" ").filter(Boolean);
  // Lithology/zone words: "BARNETT SHALE" is listed as an alias; an unlisted "STRAWN SHALE" or "3RD BONE SPRING CARB" is a part of the unit.
  const keep = words.filter(w => !LITHO.has(w));
  if (keep.length && keep.length < words.length) {
    const r = resolve(keep.join(" "));
    if (r) return { ...r, match: "interpretive", subunit: r.subunit ?? words.filter(w => LITHO.has(w)).join(" ") };
  }
  // Part qualifiers before or after the name: "LOWER GRAYBURG", "SAN ANDRES P1", "QUEEN B", "WOLFCAMP A1".
  const parts = words.filter(w => PART.has(w) || /^[A-D]\d$|^[A-D]-?\d$|^\d(ST|ND|RD|TH)?$|^[IVX]+$|^P\d$|^[A-Z]-\d$|^C-\d$/.test(w));
  const rest = words.filter(w => !parts.includes(w));
  if (parts.length && rest.length) {
    // A bench letter glued to a number ("A1", "B2") is a sub-bench of that bench: try "WOLFCAMP A" first.
    const bench = parts.find(w => /^[A-D]\d$/.test(w));
    if (bench) { const b = lookup(`${rest.join(" ")} ${bench[0]}`); if (b) return { unit: b.unit, match: "interpretive", subunit: bench, fuzzy: false }; }
    const r = resolve(rest.join(" "));
    if (r) {
      // The qualifier may name a listed unit once the rest is corrected: "UPPER SRABERRY" → Upper Spraberry, "SECOND BONE SPRNG" → Second Bone Spring.
      const q = parts.join(" ");
      const named = lookup(`${q} ${r.unit.canonical}`) ?? lookup(`${r.unit.canonical} ${q}`);
      if (named && r.match !== "interpretive" && !r.subunit) return { unit: named.unit, match: r.fuzzy ? "alias" : named.match, subunit: null, fuzzy: r.fuzzy };
      return { ...r, match: "interpretive", subunit: [q, r.subunit].filter(Boolean).join(" ") };
    }
  }
  // A name that is a listed name plus a few unrecognised characters ("SAN ANDRES M1", "CHERRY CANYON K") names a part of it.
  const k = key(core);
  for (const [cand, m] of [...EXACT, ...ALIAS]) {
    if (cand.length >= 5 && k.length - cand.length <= 3 && k.length > cand.length && k.startsWith(cand)) return { unit: m, match: "interpretive", subunit: k.slice(cand.length), fuzzy: false };
  }
  const f = fuzzy(core);
  if (f) return { unit: f, match: "alias", subunit: null, fuzzy: true };
  return null;
}

/** Distinct filed names kept (MINERALFLOW_FORMATION_NAME_CACHE, default 50,000, about 15 MB); the oldest leave first. */
const NORMALISED_MAX = Math.max(0, Number(process.env.MINERALFLOW_FORMATION_NAME_CACHE ?? 50_000) || 0);
const NORMALISED = new Map<string, FormationMatch>();

/**
 * Normalise a filed formation name to the canonical unit.
 *
 *   normaliseFormation("SAN ANDRES - ACTIVE CO2 FLOOD; HIGH FLOWS")  → San Andres, exact, remark kept
 *   normaliseFormation("WITCHITA ALBANY")                            → Wichita-Albany, alias
 *   normaliseFormation("TOP OF LOWER SPRABERRY")                     → Lower Spraberry, exact
 *   normaliseFormation("SECOND BONE SPRING_SAND")                    → Second Bone Spring, alias
 *   normaliseFormation("SPRABERRY / DEAN")                           → Spraberry, interpretive (parts Spraberry, Dean)
 *   normaliseFormation("BASE DEAN")                                  → Dean, boundary base
 *   normaliseFormation("QUEEN CITY - INJECTION/DISPOSAL")             → Queen City (Gulf Coast), flags disposal, injection
 *   normaliseFormation("VILLAGE BEND")                               → null (not a unit this dictionary holds)
 */
export function normaliseFormation(filed: string): FormationMatch {
  // Memoised: the result depends only on the filed text and the fixed dictionary above, and the same few thousand
  // names are filed on hundreds of thousands of wells (a discovery campaign normalised them millions of times; the
  // spelling-distance search made that 60% of its CPU). Each caller gets its own copy, so none can alter another's.
  if (typeof filed !== "string" || NORMALISED_MAX === 0) return normaliseUncached(filed);
  let m = NORMALISED.get(filed);
  if (!m) {
    m = normaliseUncached(filed);
    if (NORMALISED.size >= NORMALISED_MAX) NORMALISED.delete(NORMALISED.keys().next().value!);
    NORMALISED.set(filed, m);
  }
  return { ...m, flags: [...m.flags], parts: m.parts ? [...m.parts] : null };
}

function normaliseUncached(filed: string): FormationMatch {
  const none = (name: string, remark: string | null, boundary: "top" | "base" = "top"): FormationMatch => ({ filed, name, canonical: null, match: null, boundary, remark, flags: filingFlags(remark), subunit: null, parts: null, fuzzy: false, order: null });
  let s = (filed ?? "").toUpperCase().replace(/\s+/g, " ").trim();
  // Operator remarks follow " - " (sometimes "- " or " -"): "WOLFCAMP - HIGH PRESSURE, H2S".
  let remark: string | null = null;
  const dash = s.match(/^(.+?)(?:\s+-\s*|\s*-\s+)(.+)$/);
  if (dash) { s = dash[1]; remark = dash[2]; }
  // Inverted qualifiers: "CLEARFORK, UPPER" → "UPPER CLEARFORK"; any other comma starts a remark.
  const inv = s.match(/^([^,]+),\s*(UPPER|LOWER|MIDDLE)$/);
  if (inv) s = `${inv[2]} ${inv[1]}`;
  else if (s.includes(",") && !/\(.*,.*\)/.test(s)) { const [a, ...b] = s.split(","); s = a; remark = [b.join(",").trim(), remark].filter(Boolean).join("; ") || remark; }
  if (s.includes(";")) { const [a, ...b] = s.split(";"); s = a; remark = [b.join(";").trim(), remark].filter(Boolean).join("; "); }
  s = s.replace(/_/g, " ").replace(/["'`]/g, "").replace(/\.(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
  for (const [w, o] of Object.entries(ORDINAL)) s = s.replace(new RegExp(`\\b${w}\\b`, "g"), o);
  // Top/base words.
  let boundary: "top" | "base" = "top";
  const base = s.match(/^(?:BASE OF|BASE|BTM OF|BTM|BOTTOM OF|BOTTOM|B)\s+(.+)$/) ?? s.match(/^(.+?)\s+(?:BASE|BTM|BOTTOM)$/);
  if (base) { boundary = "base"; s = base[1]; }
  else s = s.replace(/^(?:TOP OF|TOP|T)\s+/, "").replace(/\s+TOP$/, "");
  s = s.replace(/^(?:FORMATION|FM)\s+/, "").replace(/\s+(?:FORMATION|FM|FMN)$/, "").trim();
  if (!s || NOT_UNITS.test(s)) return none(s, remark, boundary);
  const done = (r: NonNullable<ReturnType<typeof resolve>>, parts: string[] | null = null, match: MatchLevel = r.match): FormationMatch =>
    ({ filed, name: s, canonical: r.unit.canonical, match: boundary === "base" ? "interpretive" : match, boundary, remark, flags: filingFlags(remark), subunit: r.subunit, parts, fuzzy: r.fuzzy, order: r.unit.order });
  // Combined names: "SPRABERRY / DEAN", "CANYON-STRAWN", "QUEEN-SEVEN RIVERS", "RED BED/SR", "ATOKA/BEND" → the shallowest recognised part.
  const combined = (sep: RegExp): FormationMatch | null => {
    const pieces = s.split(sep).map(x => x.trim()).filter(Boolean);
    if (pieces.length < 2) return null;
    const found = pieces.map(resolve).filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => a.unit.order - b.unit.order);
    return found.length ? done(found[0], [...new Set(found.map(f => f.unit.canonical))], "interpretive") : null;
  };
  const listed = lookup(s);
  if (listed) return done({ ...listed, subunit: null, fuzzy: false });
  if (/\/|\s&\s|\sAND\s/.test(s)) return combined(/\s*\/\s*|\s+&\s+|\s+AND\s+/) ?? none(s, remark, boundary);
  const whole = resolve(s);
  if (whole) return done(whole);
  return combined(/-/) ?? none(s, remark, boundary);
}

/** Rock words, spelled out or abbreviated, that a field or filing puts after a unit's name; each with its spelled-out form. */
const ROCK: Record<string, string> = { SAND: "SAND", SANDS: "SANDS", SANDSTONE: "SANDSTONE", SD: "SAND", SDS: "SANDS", SS: "SANDSTONE", LIME: "LIME", LIMESTONE: "LIMESTONE", LM: "LIME", LS: "LIME",
  SHALE: "SHALE", SH: "SHALE", DOLOMITE: "DOLOMITE", DOLO: "DOLOMITE", DOL: "DOLOMITE" };
/**
 * The unit a name denotes when it is a unit's own name (exact or alias) followed only by rock words, spelled out or
 * abbreviated: "CANYON SD." → Canyon, "PALO PINTO LM." → Palo Pinto, "CISCO SS" → Cisco. Anything else qualifying the
 * name keeps it unresolved (null): a part ("CANYON SD., LO."), a bench or zone letter ("CANYON REEF B"), a depth, a
 * combination, a base pick. Names that denote a different unit with a rock word ("COTTON VALLEY LM") are not stripped.
 */
export function unitWithLithology(name: string): string | null {
  const words = (name ?? "").toUpperCase().replace(/[.,;]/g, " ").split(/\s+/).filter(Boolean);
  let n = words.length;
  while (n > 1 && ROCK[words[n - 1]]) n--;
  if (n === words.length) return null;
  if (OTHER_UNITS.has(key(words.map(w => ROCK[w] ?? w).join(" "))) || OTHER_UNITS.has(key(words.join(" ")))) return null;
  const m = normaliseFormation(words.slice(0, n).join(" "));
  return m.canonical && m.boundary === "top" && m.match !== "interpretive" && !m.remark ? m.canonical : null;
}

/** Stratigraphic comparison of two canonical units (negative when `a` is shallower). Unknown units sort last. */
export function compareStratigraphic(a: string, b: string): number {
  return (formationUnit(a)?.order ?? Infinity) - (formationUnit(b)?.order ?? Infinity);
}

/** True when `unit` is `ancestor` or lies inside it (member of, bench of …). */
export function isWithin(unit: string, ancestor: string): boolean {
  for (let u: FormationUnit | null = formationUnit(unit), n = 0; u && n < 8; u = u.parent ? formationUnit(u.parent) : null, n++) if (u.canonical === ancestor) return true;
  return false;
}
