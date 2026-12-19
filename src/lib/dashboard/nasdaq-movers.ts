import { quoteChangePercent } from "@/lib/domain/market-math";
import { fetchYahooEquityQuotesDetailed } from "@/lib/market-data/earnings/yahoo";
import { getNasdaqDirectory } from "@/lib/providers/nasdaq/listings";
import {
  rankDailyMovers,
  type DailyMover,
  type HeatmapMovers,
} from "./heatmap-movers";

type Listing = Omit<DailyMover, "changePercent"> & {
  changePercent: number | null;
};
export type NasdaqMovers = HeatmapMovers & {
  other: Listing[];
  incomplete: boolean;
};

const REFRESH_MS = 120_000;
let cache: { data: NasdaqMovers; expiresAt: number } | undefined;
let pending: Promise<NasdaqMovers> | undefined;

async function load(demo: boolean): Promise<NasdaqMovers> {
  const demoQuotes = demo
    ? (await import("@/lib/market-data/watchlist-service"))
        .fixtureWatchlistRows()
        .filter(({ ticker }) =>
          [
            "AAPL",
            "MSFT",
            "NVDA",
            "AMD",
            "AVGO",
            "PLTR",
            "CEG",
            "EQIX",
            "IREN",
          ].includes(ticker),
        )
    : null;
  const directory = demoQuotes
    ? new Map(demoQuotes.map(({ ticker, name }) => [ticker, name ?? ticker]))
    : await getNasdaqDirectory();
  // The exchange directory also includes instruments issued alongside shares.
  const stockEntries = [...directory].filter(
    ([, name]) =>
      !/ - (?:[^-]*\b(?:warrants?|rights|units|notes|debentures)\b)/i.test(
        name,
      ),
  );
  const batch = demoQuotes
    ? null
    : await fetchYahooEquityQuotesDetailed(
        stockEntries.map(([ticker]) => ticker),
        {},
        { chunkSize: 200, signal: AbortSignal.timeout(40_000) },
      );
  const fixtures = new Map(demoQuotes?.map((quote) => [quote.ticker, quote]));
  const movers: DailyMover[] = [];
  const other: Listing[] = [];
  for (const [ticker, name] of stockEntries) {
    const quote = batch?.quotes.get(ticker);
    if (quote?.quoteType && quote.quoteType !== "EQUITY") continue;
    const fixture = fixtures.get(ticker);
    const last = fixture?.last ?? quote?.regularPrice ?? null;
    const changePercent = fixture
      ? fixture.change1dPercent
      : quoteChangePercent({
          changePercent: quote?.regularChangePercent,
          last,
          priorClose: quote?.previousClose,
        });
    const row = { ticker, last, groups: [quote?.name ?? name] };
    if (changePercent) movers.push({ ...row, changePercent });
    else other.push({ ...row, changePercent });
  }
  return {
    ...rankDailyMovers(
      movers,
      movers.length + other.filter((row) => row.changePercent === 0).length,
      movers.length + other.length,
    ),
    other,
    incomplete: Boolean(batch?.failures.length),
  };
}

export function loadNasdaqMovers(demo = false): Promise<NasdaqMovers> {
  if (demo) return load(true);
  if (cache && cache.expiresAt > Date.now()) return Promise.resolve(cache.data);
  pending ??= load(false)
    .then((data) => {
      if (!data.priced) throw new Error("Nasdaq quotes unavailable");
      cache = {
        data,
        expiresAt: Date.now() + (data.incomplete ? 60_000 : REFRESH_MS),
      };
      return data;
    })
    .finally(() => {
      pending = undefined;
    });
  return pending;
}
