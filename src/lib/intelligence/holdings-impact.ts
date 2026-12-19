import type { NormalizedBar } from "@/lib/providers/types";
import { COMPANY_SPECIFIC_TYPES } from "./event-classify";
import type { IntelligenceEvent } from "./types";

type ImpactBar = Pick<NormalizedBar, "barStart" | "barEnd" | "close">;
export type ImpactPriceHistory = Readonly<Record<string, readonly ImpactBar[]>>;
type ImpactEvent = Pick<IntelligenceEvent, "sentiment" | "novelty" | "eventType" | "representative" | "materialityScore">;

const MINUTE_MS = 60_000;
export const IMPACT_BAR_MINUTES = 15;
export const IMPACT_LOOKBACK_MS = 72 * 60 * MINUTE_MS;

function barEnd(bar: ImpactBar): number {
  return bar.barEnd ? Date.parse(bar.barEnd) : Date.parse(bar.barStart) + IMPACT_BAR_MINUTES * MINUTE_MS;
}

function observedReturn(
  bars: readonly ImpactBar[] | undefined,
  publishedAt: number,
  now: number,
) {
  const nearestBefore = publishedAt - 30 * MINUTE_MS;
  const earliestAfter = publishedAt + 30 * MINUTE_MS;
  const latestAfter = Math.min(publishedAt + 60 * MINUTE_MS, now);
  let before: { end: number; close: number } | undefined;
  let after: { end: number; close: number } | undefined;
  for (const bar of bars ?? []) {
    const close = bar.close;
    if (close == null || !Number.isFinite(close) || close <= 0) continue;
    const end = barEnd(bar);
    if (end >= nearestBefore && end <= publishedAt && (!before || end > before.end)) {
      before = { end, close };
    }
    if (end >= earliestAfter && end <= latestAfter && (!after || end < after.end)) {
      after = { end, close };
    }
  }
  return before && after ? {
    percent: (after.close / before.close - 1) * 100,
    start: before.end,
    end: after.end,
  } : null;
}

function benchmarkReturn(
  bars: readonly ImpactBar[] | undefined,
  window: { start: number; end: number },
): number | null {
  const start = bars?.find((bar) => barEnd(bar) === window.start)?.close;
  const end = bars?.find((bar) => barEnd(bar) === window.end)?.close;
  if (start == null || end == null || !Number.isFinite(start) || !Number.isFinite(end) || start <= 0 || end <= 0) return null;
  return (end / start - 1) * 100;
}

export function holdingsImpact(
  event: ImpactEvent,
  ticker: string,
  peer: boolean,
  history: ImpactPriceHistory,
  now: number,
) {
  const directional = event.sentiment === "positive" || event.sentiment === "negative";
  const fresh = event.novelty === "new" || event.novelty === "update";
  const companyEvent = COMPANY_SPECIFIC_TYPES.has(event.eventType);
  const strongSource = event.representative.sourceClass === "primary" || event.representative.sourceClass === "wire";
  const base = peer
    ? 1 + Number(companyEvent || directional) + Number(fresh && directional)
    : 2 + Number(companyEvent) + Number(directional) + Number(strongSource) + Number(fresh && event.materialityScore >= 70);
  const reaction = observedReturn(history[ticker], Date.parse(event.representative.publishedAt), now);
  if (!reaction) return { score: base, reaction: null };

  const market = ticker === "SPY" ? null : benchmarkReturn(history.SPY, reaction);
  const excess = market == null ? null : reaction.percent - market;
  const magnitude = excess == null
    ? Math.abs(reaction.percent)
    : Math.sign(excess) === Math.sign(reaction.percent)
      ? Math.min(Math.abs(reaction.percent), Math.abs(excess))
      : 0;
  const toneAgrees = event.sentiment === "positive" ? reaction.percent > 0
    : event.sentiment === "negative" ? reaction.percent < 0 : true;

  let score = base;
  if (fresh && (companyEvent || directional) && toneAgrees && magnitude >= 1.5) {
    if (peer) {
      score = Math.max(base, magnitude >= 3 ? 5 : 4);
    } else if (magnitude >= 5 && market != null) {
      score = 10;
    } else {
      score = magnitude >= 3 ? (market == null ? 8 : 9) : 7;
    }
  }
  return { score, reaction: { percent: reaction.percent, excess } };
}
