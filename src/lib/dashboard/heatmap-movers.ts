import { toCanonicalSymbol } from "@/lib/market-data/earnings/symbols";
import { SECTOR_ETFS } from "@/lib/market-data/universe";
import type { CoverageSector } from "@/lib/watchlists/types";

export type DailyMover = {
  ticker: string;
  last: number | null;
  changePercent: number;
  groups: string[];
};

export type HeatmapMovers = {
  gainers: DailyMover[];
  losers: DailyMover[];
  priced: number;
  total: number;
};

export function isCompanyGroup(sector: CoverageSector) {
  return (
    !sector.archivedAt &&
    !sector.screenKey &&
    ["industry", "sector", "theme"].includes(sector.kind)
  );
}

export function rankHeatmapMovers(
  sectors: CoverageSector[],
  quotes: {
    ticker: string;
    last: number | null;
    changePercent: number | null;
  }[],
): HeatmapMovers {
  const groups = new Map<string, Set<string>>();
  function add(symbol: string, group: string) {
    const ticker = toCanonicalSymbol(symbol);
    if (!ticker) return;
    const membership = groups.get(ticker) ?? new Set<string>();
    membership.add(group);
    groups.set(ticker, membership);
  }
  for (const symbol of SECTOR_ETFS) add(symbol, "Market ETFs");
  for (const sector of sectors.filter(isCompanyGroup)) {
    for (const symbol of sector.symbols) add(symbol, sector.name);
  }
  const priced = new Map<string, DailyMover>();
  for (const { ticker: symbol, last, changePercent } of quotes) {
    const ticker = toCanonicalSymbol(symbol);
    if (!ticker || changePercent == null || !Number.isFinite(changePercent))
      continue;
    const names = groups.get(ticker);
    if (names)
      priced.set(ticker, { ticker, last, changePercent, groups: [...names] });
  }
  return rankDailyMovers([...priced.values()], priced.size, groups.size);
}

export function rankDailyMovers(
  rows: DailyMover[],
  priced: number,
  total: number,
): HeatmapMovers {
  return {
    gainers: rows
      .filter((row) => row.changePercent > 0)
      .sort(
        (a, b) =>
          b.changePercent - a.changePercent || a.ticker.localeCompare(b.ticker),
      ),
    losers: rows
      .filter((row) => row.changePercent < 0)
      .sort(
        (a, b) =>
          a.changePercent - b.changePercent || a.ticker.localeCompare(b.ticker),
      ),
    priced,
    total,
  };
}
