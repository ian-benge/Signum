import type { MarketPulseDriver } from "@/lib/market-data/market-pulse";
import type { JoinedMover } from "@/lib/market-data/overview-movers";
import type { DashboardWatchlistRow } from "@/lib/market-data/watchlist-types";
import { selectNextHighImpactRisk } from "@/lib/market-data/next-risk";
import type { CausalStatus, NormalizedCalendarEvent } from "@/lib/providers/types";
import { formatSignedPercent } from "@/lib/utils/format";
import { flagsFor } from "@/lib/watchlists/analytics";
import type { DashboardCoverageDigest } from "@/lib/watchlists/dashboard-digest";
import type { DashboardBookImpact } from "@/lib/dashboard/book-impact";

export type AttentionItem = {
  id: string;
  kind: "driver" | "mover" | "event" | "coverage" | "book";
  kicker: string;
  print: string;
  ticker?: string;
  causalStatus?: CausalStatus;
};

function countdown(target: string, asOf: string): string | null {
  const milliseconds = Date.parse(target) - Date.parse(asOf);
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return null;
  const minutes = Math.floor(milliseconds / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  return days ? `${days}d ${hours}h` : hours ? `${hours}h ${mins}m` : `${mins}m`;
}

function unusualFromWatchlist(
  rows: DashboardWatchlistRow[] | null | undefined,
  marketSession?: string | null,
): DashboardWatchlistRow | null {
  const ranked = [...(rows ?? [])]
    .map((row) => ({
      row,
      flags: flagsFor({
        change1dPercent: row.change1dPercent,
        relativeVolume: row.relativeVolume,
        vsGroup1dPercent: null,
        preMarketChangePercent: row.preMarketChangePercent ?? null,
        afterHoursChangePercent: row.afterHoursChangePercent ?? null,
        marketSession,
      }),
    }))
    .filter(
      ({ flags }) =>
        flags.includes("rvol") || flags.includes("move") || flags.includes("peer"),
    )
    .sort((a, b) => {
      const aScore =
        (a.row.relativeVolume ?? 0) * Math.abs(a.row.change1dPercent ?? 0);
      const bScore =
        (b.row.relativeVolume ?? 0) * Math.abs(b.row.change1dPercent ?? 0);
      return bScore - aScore;
    });
  return ranked[0]?.row ?? null;
}

export function buildAttentionItems(input: {
  drivers: MarketPulseDriver[];
  movers: JoinedMover[];
  watchlist: DashboardWatchlistRow[] | null | undefined;
  calendar: NormalizedCalendarEvent[];
  asOf: string;
  coverage?: DashboardCoverageDigest | null;
  marketSession?: string | null;
  book?: DashboardBookImpact | null;
}): AttentionItem[] {
  const usedTickers = new Set<string>();
  const items: AttentionItem[] = [];

  const event = selectNextHighImpactRisk(input.calendar, input.asOf);
  if (event) {
    const until = countdown(event.scheduledAt, input.asOf);
    items.push({
      id: `event-${event.id}`,
      kind: "event",
      kicker: "Next USD high-impact",
      print: until ? `${event.title} · ${until}` : event.title,
    });
  }

  const tapeLive = input.marketSession !== "closed";

  const mover = tapeLive ? input.movers[0] : undefined;
  if (mover) {
    usedTickers.add(mover.ticker);
    items.push({
      id: `mover-${mover.ticker}`,
      kind: "mover",
      kicker:
        mover.causalStatus === "confirmed"
          ? "Mover · confirmed"
          : mover.causalStatus === "reported"
            ? "Mover · reported"
            : mover.causalStatus === "inferred"
              ? "Mover · inferred"
              : "Mover · unclear",
      print: mover.headlineTitle
        ? `${mover.ticker} ${formatSignedPercent(mover.changePercent)} · ${mover.headlineTitle}`
        : `${mover.ticker} ${formatSignedPercent(mover.changePercent)}`,
      ticker: mover.ticker,
      causalStatus: mover.causalStatus,
    });
  }

  const coverageHit = tapeLive
    ? input.coverage?.exceptions.find((row) => !usedTickers.has(row.ticker)) ??
    (() => {
      const row = unusualFromWatchlist(input.watchlist, input.marketSession);
      return row && !usedTickers.has(row.ticker)
        ? {
            ticker: row.ticker,
            flags: flagsFor({
              change1dPercent: row.change1dPercent,
              relativeVolume: row.relativeVolume,
              vsGroup1dPercent: null,
              preMarketChangePercent: row.preMarketChangePercent ?? null,
              afterHoursChangePercent: row.afterHoursChangePercent ?? null,
              marketSession: input.marketSession,
            }),
            change1dPercent: row.change1dPercent,
            relativeVolume: row.relativeVolume,
          }
        : null;
    })()
    : null;
  if (coverageHit) {
    usedTickers.add(coverageHit.ticker);
    const rvol =
      coverageHit.relativeVolume != null
        ? `${coverageHit.relativeVolume.toFixed(1)}×`
        : null;
    items.push({
      id: `coverage-${coverageHit.ticker}`,
      kind: "coverage",
      kicker: "Coverage unusual",
      print: rvol
        ? `${coverageHit.ticker} ${formatSignedPercent(coverageHit.change1dPercent)} · ${rvol}`
        : `${coverageHit.ticker} ${formatSignedPercent(coverageHit.change1dPercent)}`,
      ticker: coverageHit.ticker,
    });
  }

  const bookHit = tapeLive
    ? (input.book?.contributors.find(
        (row) => row.unexplained && !usedTickers.has(row.ticker),
      ) ??
      input.book?.contributors.find((row) => !usedTickers.has(row.ticker)))
    : undefined;
  if (bookHit) {
    usedTickers.add(bookHit.ticker);
    items.push({
      id: `book-${bookHit.ticker}`,
      kind: "book",
      kicker: bookHit.unexplained ? "Book · unexplained" : "Book impact",
      print:
        bookHit.dayPercent != null
          ? `${bookHit.ticker} ${formatSignedPercent(bookHit.dayPercent)}`
          : bookHit.ticker,
      ticker: bookHit.ticker,
    });
  }

  const driver = [...input.drivers]
    .filter((item) =>
      item.contribution != null && item.id !== "breadth" &&
      item.rawValue != null && item.quote && !usedTickers.has(item.quote.ticker)
    )
    .sort(
      (a, b) => Math.abs(b.contribution ?? 0) - Math.abs(a.contribution ?? 0),
    )[0];
  if (driver?.quote && driver.rawValue != null) {
    items.push({
      id: `driver-${driver.id}`,
      kind: "driver",
      kicker: "Pulse driver",
      print: `${driver.quote.ticker} ${formatSignedPercent(driver.rawValue)}`,
      ticker: driver.quote.ticker,
    });
  }

  return items;
}
