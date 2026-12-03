/**
 * The proposal schema: layout metadata only. There is no field for a curve value at any depth. The JSON schema is
 * sent to the model (structured output); the zod schema validates what comes back, and drops anything outside it.
 * Every position is in pixels of one of the images shown, named by `image`.
 */
import { z } from "zod";

export const IMAGE_IDS = ["scale_box", "body", "overview"] as const;
export type ImageId = (typeof IMAGE_IDS)[number];

const num = { type: "number" } as const;
const str = { type: "string" } as const;
const obj = (properties: Record<string, unknown>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const arr = (items: unknown) => ({ type: "array", items });
const image = (ids: readonly ImageId[]) => ({ type: "string", enum: [...ids] });
const box = obj({ x0: num, y0: num, x1: num, y1: num });
const printed = (ids: readonly ImageId[]) => obj({ text: str, image: image(ids), box });

/**
 * JSON schema of the proposal, sent as the structured-output format. It avoids nullable alternatives (structured
 * output compiles them into a grammar that grows with every alternative): absent values are "" or empty arrays.
 */
export const PROPOSAL_SCHEMA: Record<string, unknown> = obj({
  tracks: arr(obj({ id: str, image: image(["body", "scale_box"]), x_left: num, x_right: num })),
  depth_column: arr(obj({ image: image(["body", "scale_box"]), x_left: num, x_right: num })),
  depth_numbers: arr(printed(["body"])),
  curves: arr(obj({
    name: str,
    unit: str,
    track_ids: arr(str),
    scale_left: printed(["scale_box"]),
    scale_right: printed(["scale_box"]),
    scale_kind: { type: "string", enum: ["linear", "logarithmic", "unknown"] },
    line_style: { type: "string", enum: ["solid", "dashed", "dotted", "dash_dot", "other", "unknown"] },
    colour: str,
    backup_scale: str,
  })),
  shared_tracks: arr(obj({ track_id: str, curve_names: arr(str) })),
  sections: arr(obj({ y_top: num, y_bottom: num })),
  changes: arr(obj({ kind: { type: "string", enum: ["scale", "backup", "section"] }, image: image(["overview", "body"]), y: num, description: str })),
  notes: str,
});

const zNum = z.number().finite();
const zBox = z.object({ x0: zNum, y0: zNum, x1: zNum, y1: zNum });
const zPrinted = (ids: [ImageId, ...ImageId[]]) => z.object({ text: z.string(), image: z.enum(ids), box: zBox });
/** "" (nothing printed or not seen) becomes null. */
const zOpt = z.string().transform(v => (v.trim() ? v : null));

/** Validation of the model's output. Unknown keys are dropped (zod strips them); a value of the wrong type fails the whole proposal. */
export const Proposal = z.object({
  tracks: z.array(z.object({ id: z.string(), image: z.enum(["body", "scale_box"]), x_left: zNum, x_right: zNum })),
  depth_column: z.array(z.object({ image: z.enum(["body", "scale_box"]), x_left: zNum, x_right: zNum })).max(1).transform(a => a[0] ?? null),
  depth_numbers: z.array(zPrinted(["body"])),
  curves: z.array(z.object({
    name: z.string(),
    unit: zOpt,
    track_ids: z.array(z.string()),
    // A scale end with no printed text was not seen.
    scale_left: zPrinted(["scale_box"]).transform(v => (v.text.trim() ? v : null)),
    scale_right: zPrinted(["scale_box"]).transform(v => (v.text.trim() ? v : null)),
    scale_kind: z.enum(["linear", "logarithmic", "unknown"]),
    line_style: z.enum(["solid", "dashed", "dotted", "dash_dot", "other", "unknown"]),
    colour: zOpt,
    backup_scale: zOpt,
  })),
  shared_tracks: z.array(z.object({ track_id: z.string(), curve_names: z.array(z.string()) })),
  sections: z.array(z.object({ y_top: zNum, y_bottom: zNum })),
  changes: z.array(z.object({ kind: z.enum(["scale", "backup", "section"]), image: z.enum(["overview", "body"]), y: zNum, description: z.string() })),
  notes: z.string(),
});
export type Proposal = z.infer<typeof Proposal>;
export type ProposedCurve = Proposal["curves"][number];

/** Validate a reply; returns the proposal (extra fields dropped) or the reason it was rejected. */
export function parseProposal(json: unknown): { ok: true; proposal: Proposal; dropped: number } | { ok: false; reason: string } {
  const r = Proposal.safeParse(json);
  if (!r.success) return { ok: false, reason: r.error.issues.slice(0, 4).map(i => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ") };
  return { ok: true, proposal: r.data, dropped: outsideSchema(json, PROPOSAL_SCHEMA) };
}

/** Number of object keys in `x` that the JSON schema `s` does not define (each counted once, with whatever it holds). */
export function outsideSchema(x: unknown, s: unknown): number {
  const sc = s as { type?: string; items?: unknown; properties?: Record<string, unknown> } | undefined;
  if (Array.isArray(x)) return sc?.type === "array" ? x.reduce((n: number, v) => n + outsideSchema(v, sc.items), 0) : 0;
  if (x && typeof x === "object" && sc?.type === "object" && sc.properties) return Object.entries(x).reduce((n: number, [k, v]) => n + (k in sc.properties! ? outsideSchema(v, sc.properties![k]) : 1), 0);
  return 0;
}
