/**
 * Rules for the well-log inbox (scripts/well-log-inbox.ts): which files it may read, which well a
 * file belongs to, and when an investigation is rerun. Pure functions.
 *
 * The inbox folder is MineralFlow's: every file in it is a candidate. The Downloads folder is the
 * user's: a file there is read only when its name carries one of the expected TRRC image file names.
 * Any other file in Downloads is never opened. That keeps a benchmark document (for example a
 * consultant's report saved there) out of reach even if its name mentions the field.
 */
import { createHash } from "node:crypto";
import { catalogIdCandidates } from "./import";

/** A browser's partial download, or a hidden or system file. */
export const isPartialOrHidden = (name: string) => name.startsWith(".") || /\.(crdownload|part|download|tmp|partial)$/i.test(name) || name === "Thumbs.db";

/** A path's well, from the nearest folder named by API number ("4216537711", "16537711" or "42-165-37711"). */
export function apiFromFolders(relPath: string): string | null {
  const dirs = relPath.split(/[\\/]/).slice(0, -1).reverse();
  for (const d of dirs) {
    const digits = d.replace(/[\s-]/g, "");
    if (/^42\d{8}$/.test(digits)) return digits;
    if (/^\d{8}$/.test(digits)) return `42${digits}`;
  }
  return null;
}

/**
 * Whether a file in the user's Downloads folder may be read: "import" when its name contains an
 * expected TRRC image file name; "hint" when it only mentions an expected well's API number (the
 * file is not read; the user is told to move it into the well's inbox folder); null otherwise.
 */
export function downloadsDecision(name: string, expectedIds: Set<string>, expectedApis: string[]): "import" | "hint" | null {
  if (isPartialOrHidden(name)) return null;
  if (catalogIdCandidates(name).some(c => expectedIds.has(c))) return "import";
  const groups: string[] = name.match(/\d+/g) ?? [];
  if (expectedApis.some(a => groups.includes(a) || groups.includes(a.slice(2)) || name.includes(`${a.slice(2, 5)}-${a.slice(5)}`))) return "hint";
  return null;
}

/** A stable request key for rerunning an investigation with a given set of held files: one rerun per set. */
export function rerunKey(investigationId: string, heldSha256s: string[]): string {
  const h = createHash("sha256").update(`${investigationId}|${[...heldSha256s].sort().join(",")}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Rerun when every expected log is held, or when new files arrived and none has arrived for the
 * settle period (the user may only obtain some of them).
 */
export function shouldRerun(s: { expected: number; held: number; importedSinceRerun: number; lastImportAt: number | null; now: number; settleMs: number }): boolean {
  if (!s.importedSinceRerun) return false;
  if (s.expected > 0 && s.held >= s.expected) return true;
  return s.lastImportAt !== null && s.now - s.lastImportAt >= s.settleMs;
}
