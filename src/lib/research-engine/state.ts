import { StateSchema } from "@langchain/langgraph";
import { z } from "zod";
import type { AgentRun } from "./harness";
import type { ModelReview } from "./claims";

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
  quant: z.object({ observation: observation.nullable() }),
  catalyst: z.object({ candidate: candidate.nullable() }),
  researchAttempts: z.union([z.literal(0), z.literal(1)]),
  maxResearchAttempts: z.literal(1),
  researchDecision: z.enum(["follow_up", "synthesize", "consult_catalyst", "consult_synthesis"]),
  missingEvidence: z.enum(["prices", "news"]).nullable(),
  followUpFindings: z.array(ArticleSchema).readonly(),
  terminationReason: z
    .enum([
      "snapshot_match",
      "follow_up_match",
      "missing_prices",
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
      "unsupported_claim",
    ]),
  }),
});

export type Research = typeof ResearchState.State;
export type Article = z.infer<typeof ArticleSchema>;
export type Snapshot = z.infer<typeof SnapshotSchema>;
export type Run = z.infer<typeof RunSchema>;

export function snapshotIds(snapshot: Snapshot) {
  return Object.values(snapshot).flatMap((item) => (item ? [item.id] : []));
}
