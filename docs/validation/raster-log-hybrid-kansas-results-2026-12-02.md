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

(Written after the counted run.)
