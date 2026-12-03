/** Visual metadata for the scanned-log digitizer: see types.ts and docs/validation/raster-log-hybrid-protocol-2026-12-02.md. */
export * from "./types";
export { PROPOSAL_SCHEMA, parseProposal, type Proposal } from "./schema";
export { PROMPT, PROMPT_VERSION, PREP, TOL } from "./protocol";
export { prepareImages, reduceRegion, reductionFor, boxToWorking, toWorking, type PreparedImage } from "./prepare";
export { verifyProposal, SCALE_SOURCE } from "./verify";
export { visionHook, type VisionService } from "./hybrid";
export { anthropicVision } from "./anthropic";
export { openAICompatibleVision } from "./openai-compatible";
export { visionModelFromEnv, visionPrices } from "./from-env";
