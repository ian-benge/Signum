import { priceReturn, reactionWindow } from "./reaction-window";
import type {
  DailyClose,
  HistoricalQuarter,
} from "@/lib/market-data/earnings/history-types";

function nthCloseAfter(
  bars: DailyClose[],
  date: string,
  n: number,
): DailyClose | null {
  const start = bars.findIndex((bar) => bar.date > date);
  if (start < 0) return null;
  return bars[start + n - 1] ?? null;
}

function movePercent(from: number, to: number): number {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === 0)
    return Number.NaN;
  return Math.round(((to - from) / Math.abs(from)) * 1000) / 10;
}

/**
 * Close-to-close reaction.
 * BMO/RTH: print hits the same session — pre = prior close, next = report-date close.
 * AMC: print is after the close — pre = report-date close, next = following session.
 */
export function attachPriceReactions(
  quarters: HistoricalQuarter[],
  bars: DailyClose[],
): HistoricalQuarter[] {
  const sorted = [...bars].sort((a, b) => a.date.localeCompare(b.date));
  return quarters.map((quarter) => {
    if (!quarter.reportDate || !sorted.length) return quarter;
    const window = reactionWindow(quarter.reportDate, quarter.session);
    const pre = sorted.find((bar) => bar.date === window?.baseline);
    const next = sorted.find((bar) => bar.date === window?.date);
    const five = window ? nthCloseAfter(sorted, window.baseline, 5) : null;
    const nextPct =
      window && Date.now() >= window.close
        ? priceReturn(pre?.close, next?.close)
        : null;
    const fivePct =
      pre && five ? movePercent(pre.close, five.close) : Number.NaN;
    return {
      ...quarter,
      reactionNextPercent: Number.isFinite(nextPct) ? nextPct : null,
      reactionFiveDayPercent: Number.isFinite(fivePct) ? fivePct : null,
      missing: quarter.missing
        .filter(
          (field) => field !== "reactionNext" && field !== "reactionFiveDay",
        )
        .concat([
          ...(Number.isFinite(nextPct) ? [] : ["reactionNext"]),
          ...(Number.isFinite(fivePct) ? [] : ["reactionFiveDay"]),
        ]),
    };
  });
}
