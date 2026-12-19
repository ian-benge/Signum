import { z } from "zod";
import { isEligible } from "./evidence";
import { createNewsSearch, followUp } from "./follow-up";
import { ArticleSchema, RunSchema, snapshotIds, source, type Research, type Run } from "./state";

// The model can choose the question, never the clock, credentials, URL or universe.
export const ToolInput = z.strictObject({ symbol: z.string().regex(/^[A-Z]{1,8}$/) });
const record = { ...source, observedAt: RunSchema.shape.cutoff };
const filing = z.strictObject({
  ...record,
  kind: z.literal("disclosed_supplier"),
  supplier: ToolInput.shape.symbol,
});
const history = z.strictObject({
  ...record,
  kind: z.literal("prior_session_return_pct"),
  value: z.number(),
});
const sector = z.strictObject({
  ...record,
  kind: z.literal("automation_sector_return_pct"),
  value: z.number(),
});
const calendar = z.strictObject({
  ...record,
  kind: z.literal("briefing_scheduled"),
  scheduledFor: RunSchema.shape.cutoff,
});
const Supplement = z.discriminatedUnion("kind", [filing, history, sector, calendar]);
export type Supplement = z.infer<typeof Supplement>;

export const toolDescriptions = {
  searchNews: "Look for an issuer contract award during the measured move.",
  retrieveCompanyFilings: "Identify a supplier disclosed in the issuer's filing.",
  getHistoricalPriceAction: "Check the issuer's prior session return for reversal or continuation.",
  getSectorPerformance: "Compare the automation sector return over the same price window.",
  getUpcomingEvents: "Check for a scheduled company briefing. No event outcome is available.",
} as const;
export type ToolName = keyof typeof toolDescriptions;
export const toolNames = z.enum(Object.keys(toolDescriptions) as ToolName[]);

// Only the adapter sees the private index. A future reader can use the same
// fixed query and abort signal. Verify each reader against its own result schema.
type Reader = (run: Run, signal: AbortSignal) => unknown | Promise<unknown>;
export type ToolReaders = Record<ToolName, Reader>;
const outputs = {
  searchNews: z.array(ArticleSchema),
  retrieveCompanyFilings: z.array(filing),
  getHistoricalPriceAction: z.array(history),
  getSectorPerformance: z.array(sector),
  getUpcomingEvents: z.array(calendar),
} satisfies Record<ToolName, z.ZodType>;

export function syntheticReaders(search: ReturnType<typeof createNewsSearch>): ToolReaders {
  return fixtureReaders(search);
}

export function fixtureSupplements(name?: ToolName) {
  if (!name || name === "searchNews") return [];
  return fixtureReaders(() => [])[name]();
}

function fixtureReaders(search: ReturnType<typeof createNewsSearch>) {
  const published = {
    symbol: "QFLX",
    observedAt: "2026-12-18T14:00:00.000Z",
    availableAt: "2026-12-18T14:01:00.000Z",
  };
  return {
    searchNews: search,
    retrieveCompanyFilings: () => [
      { ...published, id: "filing-1", kind: "disclosed_supplier", supplier: "VTRX" },
    ],
    getHistoricalPriceAction: () => [
      {
        ...published,
        id: "history-1",
        kind: "prior_session_return_pct",
        value: -1.25,
        observedAt: "2026-12-17T21:00:00.000Z",
        availableAt: "2026-12-17T21:00:02.000Z",
      },
    ],
    getSectorPerformance: () => [
      {
        ...published,
        id: "sector-1",
        kind: "automation_sector_return_pct",
        value: 0.5,
        observedAt: "2026-12-18T14:34:58.000Z",
        availableAt: "2026-12-18T14:35:00.000Z",
      },
    ],
    getUpcomingEvents: () => [
      {
        ...published,
        id: "schedule-1",
        kind: "briefing_scheduled",
        scheduledFor: "2026-12-21T15:00:00.000Z",
      },
    ],
  } satisfies ToolReaders;
}

type FactsInput = Pick<Research, "symbol" | "cutoff" | "snapshot">;
export function eligibleSupplement(state: FactsInput, item: Supplement) {
  const { previousClose, latest } = state.snapshot;
  if (!previousClose || !latest || !isEligible(state, item)) return false;
  switch (item.kind) {
    case "prior_session_return_pct":
      return item.observedAt === previousClose.observedAt;
    case "automation_sector_return_pct":
      return item.observedAt === latest.observedAt;
    case "briefing_scheduled":
      // The announcement must already be known. The scheduled event is still in the future.
      return item.scheduledFor > state.cutoff;
    case "disclosed_supplier":
      return item.supplier !== state.symbol;
  }
}

export async function readTool(
  name: ToolName,
  readers: ToolReaders,
  state: Research,
  signal: AbortSignal,
) {
  const raw = await readers[name]({ symbol: state.symbol, cutoff: state.cutoff }, signal);
  if (name === "searchNews") {
    const rows = outputs.searchNews.parse(raw);
    return { ...followUp(state, () => rows), supplements: [] };
  }
  const ids = new Set(snapshotIds(state.snapshot));
  const supplements = outputs[name].parse(raw).filter((item) => {
    if (ids.has(item.id) || !eligibleSupplement(state, item)) return false;
    ids.add(item.id);
    return true;
  });
  return { researchAttempts: 1 as const, followUpFindings: [], supplements };
}
