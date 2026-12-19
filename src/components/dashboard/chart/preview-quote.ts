import { percentChange, quoteChangePercent } from "@/lib/domain/market-math";
import type { DailyMover } from "@/lib/dashboard/heatmap-movers";
import type { JoinedMover } from "@/lib/market-data/overview-movers";
import type { DashboardWatchlistRow } from "@/lib/market-data/watchlist-types";
import type { NormalizedQuote } from "@/lib/providers/types";

export function previewQuote(
  symbol: string,
  rows: DashboardWatchlistRow[],
  tape: NormalizedQuote[],
  dailyMovers: DailyMover[],
  movers: JoinedMover[],
) {
  const matches = (item: { ticker: string }) =>
    item.ticker.toUpperCase() === symbol;
  const row = rows.find(matches);
  const quote = tape.find(matches);
  const daily = dailyMovers.find(matches);
  const mover = movers.find(matches);
  const name = row?.name ?? mover?.name;
  return {
    name: name === symbol ? undefined : name,
    last: row?.last ?? quote?.last ?? daily?.last ?? mover?.last,
    changePercent:
      row?.change1dPercent ??
      quoteChangePercent(quote) ??
      daily?.changePercent ??
      mover?.changePercent,
    fromOpen:
      row?.changeFromOpenPercent ?? percentChange(quote?.last, quote?.open),
    week: row?.change1wPercent,
    volume: row?.volume ?? quote?.volume ?? mover?.volume,
    relativeVolume: row?.relativeVolume ?? mover?.relativeVolume,
    marketCap: row?.marketCap,
    high: row?.dayHigh ?? quote?.high,
    low: row?.dayLow ?? quote?.low,
  };
}

export type PreviewQuote = ReturnType<typeof previewQuote>;
