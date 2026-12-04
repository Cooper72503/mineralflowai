/**
 * The digitizer's visual layer: prepare the images, ask the vision model once (within the investigation's budget),
 * validate the reply against the schema, and verify it by rules H1–H7. When no model can be asked — none configured,
 * no price to cap its spend, the budget reached, a transport failure or a declined request — the digitizer reads the
 * log exactly as it does without the layer.
 */
import { createHash } from "node:crypto";
import { charge, costOf, overBudget, type BudgetLedger, type TokenPrices } from "../../../brain/inference/budget";
import type { QcCheck } from "../raster-log";
import { prepareImages } from "./prepare";
import { PROMPT, PROMPT_VERSION } from "./protocol";
import { parseProposal, PROPOSAL_SCHEMA } from "./schema";
import type { HybridContext, HybridOutcome, HybridRecord, LogVisionModel, RuleResult, VisionHook, VisionReply } from "./types";
import { verifyProposal } from "./verify";

export interface VisionService {
  model: LogVisionModel;
  /** USD per million tokens. Without a price the spend cannot be capped, so the model is not asked. */
  prices: TokenPrices | null;
  /** The investigation's spending ledger (shared with the reasoning model); null outside an investigation. */
  budget: BudgetLedger | null;
  /** Replies already obtained, by request hash (the same images, prompt and model are not paid for twice). */
  cache?: { get(key: string): VisionReply | undefined | Promise<VisionReply | undefined>; set(key: string, r: VisionReply): unknown };
  /** Told of each paid call, for the job's accounting. */
  onCall?(c: { costUsd: number; usage: VisionReply["usage"]; model: string }): void;
}

const CHECK: Record<RuleResult["rule"], string> = {
  H0: "visual_proposal_valid", H1: "visual_H1_track_on_rulings", H2: "visual_H2_scale_numbers_ocr", H3: "visual_H3_scale_kind",
  H4: "visual_H4_curve_identity", H5: "visual_H5_single_curve", H6: "visual_H6_depth_crosscheck", H7: "visual_H7_scale_changes",
};
const toChecks = (rules: RuleResult[]): QcCheck[] => rules.map(r => ({ check: CHECK[r.rule], passed: r.passed, detail: r.detail, blocking: true }));

export function visionHook(svc: VisionService): VisionHook {
  const m = svc.model;
  return {
    provider: m.provider, modelId: m.id, promptVersion: PROMPT_VERSION,
    async resolve(ctx: HybridContext): Promise<HybridOutcome> {
      const images = await prepareImages(ctx.img, ctx.dpi, ctx.section);
      const h = createHash("sha256").update(`${m.provider}/${m.id}/${PROMPT_VERSION}`);
      for (const im of images) h.update(im.png);
      const key = h.digest("hex");
      let reply = await svc.cache?.get(key), cached = !!reply, costUsd: number | null = null;
      if (!reply) {
        if (!svc.prices) return { kind: "unavailable", reason: `no token prices are known for ${m.provider}/${m.id}, so its spend cannot be capped` };
        const over = svc.budget ? overBudget(svc.budget) : null;
        if (over) return { kind: "unavailable", reason: `the investigation's model budget does not allow another call (${over})` };
        try { reply = await m.propose(images, PROMPT, PROPOSAL_SCHEMA); }
        catch (e) { return { kind: "unavailable", reason: `the vision model call failed (${e instanceof Error ? e.message.slice(0, 200) : String(e)})` }; }
        costUsd = costOf(reply.usage, svc.prices);
        if (svc.budget) charge(svc.budget, costUsd, "vision");
        svc.onCall?.({ costUsd, usage: reply.usage, model: reply.model });
        await svc.cache?.set(key, reply);
      }
      if (reply.stop === "refusal") return { kind: "unavailable", reason: `the vision model declined the request (${reply.detail ?? "no reason given"})` };
      const record: HybridRecord = { provider: m.provider, modelId: m.id, answeredBy: reply.model || null, promptVersion: PROMPT_VERSION,
        images: images.map(i => ({ id: i.id, widthPx: i.width, heightPx: i.height, factor: i.factor, x0: i.x0, y0: i.y0 })), usage: reply.usage, costUsd, cached,
        proposal: null, curve: null, rules: [], outcome: "refused" };
      const parsed = reply.stop === "length" ? { ok: false as const, reason: "the reply was cut off at the output limit" } : parseProposal(reply.json);
      if (!parsed.ok) {
        record.rules = [{ rule: "H0", passed: false, detail: `the model's reply is not a valid layout proposal: ${parsed.reason}` }];
        return { kind: "refused", checks: toChecks(record.rules), record };
      }
      record.proposal = parsed.proposal;
      const v = await verifyProposal(parsed.proposal, images, ctx);
      record.curve = v.curve?.name ?? null;
      record.rules = [{ rule: "H0", passed: true, detail: `layout proposal from ${m.provider}/${reply.model || m.id} (prompt ${PROMPT_VERSION}${cached ? ", from this investigation's cache" : ""}) follows the schema${parsed.dropped ? `; ${parsed.dropped} field(s) outside the schema dropped` : ""}` }, ...v.rules];
      if (!v.scale || v.track === undefined || v.span === undefined || !v.rows) return { kind: "refused", checks: toChecks(record.rules), record };
      record.outcome = "verified";
      return { kind: "verified", track: v.track, span: v.span, scale: v.scale, rows: v.rows, checks: toChecks(record.rules), record, ...(v.separation ? { separation: v.separation } : {}) };
    },
  };
}
