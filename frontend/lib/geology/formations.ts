/**
 * Canonical formation dictionary for the Permian Basin (Delaware Basin, Central
 * Basin Platform, Midland Basin, Northwest and Eastern shelves), from the
 * Triassic redbeds to the Precambrian, with the names operators actually file.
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
 *    contacts, markers, Gulf Coast units, unknown local names).
 * A "BASE …" pick names the unit's base; it is returned with boundary "base".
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

export const FORMATIONS: FormationUnit[] = [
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
  u("Gunsight", 421.5, "member", "Pennsylvanian", "Cisco", "Eastern Shelf", ["GUNSIGHT", "GUNSIGHT LIME", "GUNSIGHT SAND"]),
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
/** Names that contain a Permian unit word but are different units elsewhere in Texas. */
const OTHER_UNITS = new Set(["QUEENCITY", "QUEENCITYSAND", "SANMIGUEL", "VILLAGEBEND"]);

export type MatchLevel = "exact" | "alias" | "interpretive";
export interface FormationMatch {
  filed: string;
  /** The name after removing remarks, top/base words and punctuation. */
  name: string;
  canonical: string | null;
  match: MatchLevel | null;
  /** A "BASE …" pick names the unit's base, not its top. */
  boundary: "top" | "base";
  /** Operator remark after the name (" - HIGH PRESSURE, H2S"), if any. */
  remark: string | null;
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
  const direct = lookup(core);
  if (direct) return { ...direct, subunit: null, fuzzy: false };
  // Parenthetical: "YATES (SMITH SAND)", "PHANTOM (WOLFCAMP)", "PRECAMBRIAN (UNDIFFERENTIATED)".
  const paren = core.match(/^(.*?)\s*\(([^)]*)\)\s*(.*)$/);
  if (paren) {
    const outside = `${paren[1]} ${paren[3]}`.trim(), inside = paren[2].trim();
    const benign = /^(UNDIFFERENTIATED|UNDIFF|UNDEFINED|GENERAL|TREND AREA)$/.test(inside);
    const o = outside ? resolve(outside) : null;
    if (o) return { ...o, match: benign ? o.match : WEAKER[o.match], subunit: benign ? o.subunit : o.subunit ?? inside };
    const i = inside ? resolve(inside) : null;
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

/**
 * Normalise a filed formation name to the canonical unit.
 *
 *   normaliseFormation("SAN ANDRES - ACTIVE CO2 FLOOD; HIGH FLOWS")  → San Andres, exact, remark kept
 *   normaliseFormation("WITCHITA ALBANY")                            → Wichita-Albany, alias
 *   normaliseFormation("TOP OF LOWER SPRABERRY")                     → Lower Spraberry, exact
 *   normaliseFormation("SECOND BONE SPRING_SAND")                    → Second Bone Spring, alias
 *   normaliseFormation("SPRABERRY / DEAN")                           → Spraberry, interpretive (parts Spraberry, Dean)
 *   normaliseFormation("BASE DEAN")                                  → Dean, boundary base
 *   normaliseFormation("QUEEN CITY")                                 → null (Gulf Coast unit)
 */
export function normaliseFormation(filed: string): FormationMatch {
  const none = (name: string, remark: string | null, boundary: "top" | "base" = "top"): FormationMatch => ({ filed, name, canonical: null, match: null, boundary, remark, subunit: null, parts: null, fuzzy: false, order: null });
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
    ({ filed, name: s, canonical: r.unit.canonical, match: boundary === "base" ? "interpretive" : match, boundary, remark, subunit: r.subunit, parts, fuzzy: r.fuzzy, order: r.unit.order });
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

/** Stratigraphic comparison of two canonical units (negative when `a` is shallower). Unknown units sort last. */
export function compareStratigraphic(a: string, b: string): number {
  return (formationUnit(a)?.order ?? Infinity) - (formationUnit(b)?.order ?? Infinity);
}

/** True when `unit` is `ancestor` or lies inside it (member of, bench of …). */
export function isWithin(unit: string, ancestor: string): boolean {
  for (let u: FormationUnit | null = formationUnit(unit), n = 0; u && n < 8; u = u.parent ? formationUnit(u.parent) : null, n++) if (u.canonical === ancestor) return true;
  return false;
}
