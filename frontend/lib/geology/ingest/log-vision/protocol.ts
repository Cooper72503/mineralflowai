/**
 * Everything a validated version of the visual layer fixes: the prompt, the proposal schema, how the images are
 * prepared, and the H1–H7 tolerances. PROMPT_VERSION hashes all of them, so a change to any one is a new version
 * that must be validated in its own right before production uses its metadata (RASTER_VALIDATION.hybrid).
 */
import { createHash } from "node:crypto";
import { SEP } from "../raster-separate";
import { PROPOSAL_SCHEMA } from "./schema";

/** Image preparation. Sizes respect the high-resolution vision limit (2576 px on the long edge, about 3.75 MP). */
export const PREP = {
  maxLongEdgePx: 2576,
  maxPixels: 3_600_000,
  /**
   * The scale-box image: from this far above the section's first row to this far below it (inches). It reaches well
   * into the section because on many logs the scale box is framed by the track rulings, so the section the digitizer
   * detects begins at the top of the scale box rather than at the top of the log body.
   */
  scaleBoxAboveIn: 2.5,
  scaleBoxBelowIn: 3,
  /**
   * On a colour scan (a TIFF with a hue plane) the scale-box and body images are shown in colour, rendered from each
   * pixel's gray level and hue (raster-log-image.ts hueCode); the overview stays gray. Gray scans are shown as before.
   */
  colourImages: true,
} as const;

/** Verification tolerances (docs/validation/raster-log-hybrid-protocol-2026-12-02.md, rules H1–H7). */
export const TOL = {
  /** H1: a proposed track edge must lie within max(4 px, 0.5% of the image width) of a detected vertical ruling. */
  h1EdgeMinPx: 4,
  h1EdgeFracWidth: 0.005,
  /** H2: the model's box around a scale number is padded by this fraction of its own height (the protocol allows at most 1). */
  h2PadFracHeight: 0.6,
  /** H4: the scale-box OCR band ends this far (in) below the lowest of the curve's scale numbers. */
  h4BelowNumbersIn: 0.3,
  /** H6: the proposed depth column must cover at least this fraction of the depth column the digitizer found. */
  h6ColumnOverlap: 0.5,
  /** H7: a reported section change within this distance (in) of a section boundary the digitizer found agrees with it. */
  h7SectionMarginIn: 0.5,
  /** H7: ... or within this many pixels of the image the change was reported in (a reduced image places it coarsely). */
  h7SectionMarginImagePx: 3,
  /** H7: when the curve's confirmed scale numbers lie inside the window, the window starts this far (in) below them. */
  h7BelowNumbersIn: 0.1,
  /** H7: what remains above the first change must be at least this long (in), or the curve is refused. */
  h7MinPartIn: 1,
} as const;

export const PROMPT = `You are reading a scanned well log: a raster image of a printed wireline log. Describe its layout as metadata in the JSON schema provided. A program will check every position you give against the pixels and will read every number itself; anything it cannot confirm is refused, so precise positions matter more than completeness.

Never report, estimate or describe a curve's value at any depth, and do not interpret the log.

The images (pixel coordinates are in each image's own pixels: x to the right, y downward, origin at the top-left corner of that image; always name the image a position refers to):
- "scale_box": the top of one depth section of the log: the scale box, where each curve's name, unit and left and right scale numbers are printed, and the top of the log body below it. The scale box may sit above the section's rulings or inside a frame that continues them; other header text may appear above it.
- "body": a strip of the same section's log body, the full width of the page: the tracks with their grid lines, the curves, and the depth column with its depth numbers. It has the same horizontal pixel scale as "scale_box"; its x positions match "scale_box" x positions.
- "overview": the whole page, reduced.

Report:
1. tracks: each track of the log body, left to right, with ids "T1", "T2", ... A track is a band between heavy vertical boundary rulings that holds curves and grid lines; the narrow column with the depth numbers is not a track. Give the x of the track's left and right boundary rulings (the centre of each ruling, measured in the "body" image), not the edge of the page or of a frame around it. Every heavy ruling that runs the length of the body is a track boundary, even when one logarithmic grid or one curve's scale spans across it, as tracks 2 and 3 of a standard log often are: report the two tracks separately and give that curve both track ids.
2. depth_column: the x range of the column where the depth numbers are printed (between its two boundary rulings): one entry, or none.
3. depth_numbers: up to 12 depth numbers printed in the depth column of the "body" image, each exactly as printed, with a tight box around the printed digits.
4. curves: every curve whose scale is printed in the scale box. For each:
   - name and unit exactly as printed (e.g. "GAMMA RAY", "API"; "ILD", "OHMM"; "RXO/RT"); unit "" if none is printed;
   - track_ids: the track(s) the curve's scale spans (one track, or adjacent tracks when one scale is printed across them);
   - scale_left and scale_right: the number printed at the left end and at the right end of that curve's scale, each exactly as printed (sign, decimal point and all characters), with a tight box around just that number in the "scale_box" image; text "" if you cannot see it clearly;
   - scale_kind: "logarithmic" if the scale and grid are logarithmic (decades), "linear" if evenly divided, else "unknown";
   - line_style and colour of the curve's trace in the body (colour "" on a black-and-white scan);
   - backup_scale: a second scale printed for the same curve (used when its trace goes off scale), as printed, or "". A backup scale is not a separate curve.
   Scale boxes often print several curves' scales in the same track, one line each, sometimes with a curve's name on the same line as its numbers. Give each curve the numbers on its own line, never another curve's numbers.
5. shared_tracks: each track that holds the traces of more than one curve, with the names of those curves.
6. sections: the depth sections of the log body (for example a repeat section and the main log), top and bottom y in the "overview" image.
7. changes: places where a curve's scale changes, where a backup scale takes over for a long interval, or where a new depth section starts (a new header or scale box within the log), with the y in the "overview" or "body" image and a short description.
8. notes: anything that makes the layout unusual, in one or two sentences.

Leave out what you cannot see clearly, or give "" where a text is asked for; do not guess.`;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** Hash of the prompt, the schema, the image preparation, the tolerances and the shared-track separation constants (H5, addendum v2). */
export const PROMPT_VERSION = sha(JSON.stringify({ PROMPT, PROPOSAL_SCHEMA, PREP, TOL, SEP })).slice(0, 12);
