import type { SessionUser } from "@/lib/auth/session";
import { localLiveEnabled } from "@/lib/dev/live-data";
import { liveSnapshot } from "@/lib/dev/live-snapshot";
import { quoteChangePercent } from "@/lib/domain/market-math";
import type { DashboardSnapshot } from "@/lib/fixtures/dashboard";
import { getMarketDataCache } from "@/lib/market-data/cache";
import { fetchYahooEquityQuotesDetailed } from "@/lib/market-data/earnings/yahoo";
import { toCanonicalSymbol } from "@/lib/market-data/earnings/symbols";
import {
  buildSectorHeatmap,
  type HeatmapCell,
} from "@/lib/market-data/overview-analytics";
import { SECTOR_ETFS } from "@/lib/market-data/universe";
import { emptyCoverageQuote } from "@/lib/watchlists/assemble";
import {
  buildDashboardCoverageDigest,
  type DashboardCoverageDigest,
} from "@/lib/watchlists/dashboard-digest";
import { quoteUniverse } from "@/lib/watchlists/service";
import { listStoredSectors } from "@/lib/watchlists/store";
import { rankHeatmapMovers, type HeatmapMovers } from "./heatmap-movers";

export type DashboardSectorHeatmap = {
  cells: HeatmapCell[];
  deskSectors: DashboardCoverageDigest["deskSectors"];
  supplemental: boolean;
  movers: HeatmapMovers;
};

export async function loadDashboardSectorHeatmap(
  user: SessionUser,
): Promise<DashboardSectorHeatmap> {
  const localTape = getMarketDataCache().getDashboardSnapshot()?.tape ?? [];
  const [coverage, hosted] = await Promise.all([
    listStoredSectors(user),
    localLiveEnabled()
      ? liveSnapshot<Pick<DashboardSnapshot, "tape">>(
          "/api/dashboard",
          {},
          AbortSignal.timeout(8_000),
        ).catch(() => null)
      : null,
  ]);
  if (coverage.persistence === "unavailable")
    throw new Error("Individual sector coverage is unavailable.");

  const tape = user.isDemo
    ? (await import("@/lib/fixtures/dashboard")).fixtureQuotes
    : (hosted?.tape ?? localTape);
  const sectors = coverage.sectors;
  const priced = new Set(
    tape.flatMap((quote) => {
      const ticker = toCanonicalSymbol(quote.ticker);
      return ticker && quoteChangePercent(quote) != null ? [ticker] : [];
    }),
  );
  const missing = (ticker: string) =>
    !priced.has(toCanonicalSymbol(ticker) ?? ticker);
  const benchmarks = sectors.flatMap((sector) =>
    sector.benchmarkSymbol ? [sector.benchmarkSymbol] : [],
  );
  const symbols = quoteUniverse(
    [...SECTOR_ETFS, ...benchmarks].filter(missing),
    sectors.map((sector) => ({
      ...sector,
      symbols: sector.symbols.filter(missing),
    })),
    [],
    Number.POSITIVE_INFINITY,
  ).filter(missing);
  const supplement =
    symbols.length && !user.isDemo
      ? await fetchYahooEquityQuotesDetailed(symbols).catch(() => null)
      : null;
  const supplementalQuotes = user.isDemo
    ? (await import("@/lib/market-data/watchlist-service"))
        .fixtureWatchlistRows()
        .filter(({ ticker }) => symbols.includes(ticker))
        .map(({ ticker, last, change1dPercent }) => ({
          ...emptyCoverageQuote(ticker),
          last,
          change1dPercent,
        }))
    : symbols.flatMap((ticker) => {
        const hit = supplement?.quotes.get(ticker);
        if (!hit) return [];
        const change = quoteChangePercent({
          changePercent: hit.changePercent,
          last: hit.price,
          priorClose: hit.previousClose,
        });
        if (change == null) return [];
        return [
          {
            ...emptyCoverageQuote(ticker),
            last: hit.price,
            priorClose: hit.previousClose ?? null,
            change1dPercent: change,
            quoteSource: "yahoo" as const,
          },
        ];
      });
  const { deskSectors } = buildDashboardCoverageDigest({
    user,
    tape,
    sectors,
    lists: [],
    supplementalQuotes,
  });
  const baskets = new Map(sectors.map((group) => [group.id, group]));
  for (const row of deskSectors) {
    const group = baskets.get(row.id);
    if (!group) continue;
    const names = new Map(group.items.map((item) => [item.ticker, item.name]));
    row.members = group.symbols.map((ticker) => {
      const name = names.get(ticker);
      return {
        ticker,
        name:
          name && name !== ticker
            ? name
            : (supplement?.quotes.get(ticker)?.name ?? name ?? null),
      };
    });
  }
  const byTicker = new Map(
    tape.map((quote) => [
      quote.ticker.toUpperCase(),
      {
        ticker: quote.ticker,
        last: quote.last,
        changePercent: quoteChangePercent(quote),
      },
    ]),
  );
  for (const quote of supplementalQuotes) {
    byTicker.set(quote.ticker, {
      ticker: quote.ticker,
      last: quote.last,
      changePercent: quote.change1dPercent,
    });
  }
  return {
    cells: buildSectorHeatmap([...byTicker.values()]),
    movers: rankHeatmapMovers(sectors, [...byTicker.values()]),
    deskSectors,
    supplemental: !user.isDemo && supplementalQuotes.length > 0,
  };
}
