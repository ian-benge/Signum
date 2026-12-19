import { StateSchema } from "@langchain/langgraph";
import { z } from "zod";
import type { AgentRun } from "./harness";
import type { ModelReview } from "./claims";
import { marketBars, MarketEvidenceSchema } from "./market";
import { MarketMeasurementSchema } from "./market-quant";

// UTC with millisecond precision keeps cutoff comparisons exact in JavaScript.
const utc = z.iso.datetime({ precision: 3 });
const id = z.string().regex(/^[a-zA-Z0-9_-]+$/);
export const RunSchema = z.object({ symbol: z.string().min(1), cutoff: utc });

export const source = {
  id,
  symbol: RunSchema.shape.symbol,
  availableAt: utc.nullish(),
};
const price = z.object({ ...source, observedAt: utc, price: z.number().positive() }).readonly();
export const ArticleSchema = z
  .object({
    ...source,
    publishedAt: utc,
    headline: z.string().min(1),
    event: z.enum(["contract_award", "annual_meeting"]),
  })
  .readonly();

export const SnapshotSchema = z
  .object({
    previousClose: price.nullable(),
    latest: price.nullable(),
    article: ArticleSchema.nullable(),
    market: MarketEvidenceSchema.optional(),
  })
  .readonly();

const observation = z.object({
  returnPct: z.number(),
  evidenceIds: z.tuple([id, id]),
});
const candidate = z.object({
  event: z.literal("contract_award"),
  evidenceId: id,
});

// Each field is a LangGraph channel. A node returns just the fields it owns.
// A completed branch can explicitly report null, distinct from an unwritten channel.
export const ResearchState = new StateSchema({
  ...RunSchema.shape,
  snapshot: SnapshotSchema,
  quant: z.object({
    observation: observation.nullable(),
    measurements: z.array(MarketMeasurementSchema).optional(),
  }),
  catalyst: z.object({ candidate: candidate.nullable() }),
  researchAttempts: z.int().min(0).max(4),
  maxResearchAttempts: z.int().min(0).max(4),
  researchDecision: z.enum([
    "follow_up",
    "synthesize",
    "consult_catalyst",
    "consult_synthesis",
    "consult_technical",
  ]),
  missingEvidence: z.enum(["prices", "news"]).nullable(),
  followUpFindings: z.array(ArticleSchema).readonly(),
  terminationReason: z
    .enum([
      "snapshot_match",
      "follow_up_match",
      "missing_prices",
      "catalyst_unavailable",
      "budget_exhausted",
      "model_complete",
      "abstained",
      "fallback",
      "rejected",
    ])
    .nullable(),
  // Internal bookkeeping only. RunSchema excludes these channels from caller input.
  // Provider messages and tool payloads have separate, strict runtime schemas.
  agent: z.custom<AgentRun>().optional(),
  modelReview: z.custom<ModelReview>().optional(),
  hypothesis: z.strictObject({
    observation: observation.nullable(),
    candidate: candidate.nullable(),
    inference: z.literal("possible_positive_reaction").nullable(),
    cause: z.literal("unknown"),
  }),
  verdict: z.object({
    checkedIds: z.array(id),
    status: z.enum(["supported", "unresolved", "rejected"]),
    reason: z.enum([
      "plausible_reaction",
      "missing_prices",
      "no_supported_reaction",
      "verified_market_observations",
      "unsupported_claim",
    ]),
  }),
});

export type Research = typeof ResearchState.State;
export type Article = z.infer<typeof ArticleSchema>;
export type Snapshot = z.infer<typeof SnapshotSchema>;
export type Run = z.infer<typeof RunSchema>;

export function snapshotIds(snapshot: Snapshot) {
  if (snapshot.market) return marketBars(snapshot.market).map((bar) => bar.id);
  return [snapshot.previousClose, snapshot.latest, snapshot.article].flatMap((item) =>
    item ? [item.id] : [],
  );
}
