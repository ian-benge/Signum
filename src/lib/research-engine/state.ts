import { StateSchema } from "@langchain/langgraph";
import { z } from "zod";

// UTC with millisecond precision keeps cutoff comparisons exact in JavaScript.
const utc = z.iso.datetime({ precision: 3 });
const id = z.string().regex(/^[a-zA-Z0-9_-]+$/);
export const RunSchema = z.object({ symbol: z.string().min(1), cutoff: utc });

const source = {
  id,
  symbol: RunSchema.shape.symbol,
  availableAt: utc.nullish(),
};
const price = z.object({ ...source, observedAt: utc, price: z.number().positive() }).readonly();
const article = z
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
    article: article.nullable(),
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
export type Snapshot = z.infer<typeof SnapshotSchema>;
export type Run = z.infer<typeof RunSchema>;

export function snapshotIds(snapshot: Snapshot) {
  return Object.values(snapshot).flatMap((item) => (item ? [item.id] : []));
}
