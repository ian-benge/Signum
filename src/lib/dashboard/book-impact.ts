import type { MoveExplanation } from "@/lib/intelligence/types";
import { applyWeights, summarizePositions } from "@/lib/positions/math";
import type {
  EnrichedPosition,
  PositionsSnapshot,
} from "@/lib/positions/types";

export type BookImpactContributor = {
  id?: string;
  ticker: string;
  side: "long" | "short";
  dayPnl: number | null;
  dayPercent: number | null;
  unexplained: boolean;
};

type BookImpactPosition = BookImpactContributor & { id: string };

export type BookImpactAccount = {
  id: string;
  title: string;
  brokerageName: string | null;
  openCount: number;
  dayPnl: number | null;
  dayPercent: number | null;
  contributors: BookImpactContributor[];
  openPositions?: BookImpactPosition[];
};

export type DashboardBookImpact = {
  asOf: string;
  openCount: number;
  quotedCount: number;
  ownerLocked: boolean;
  persistence: PositionsSnapshot["persistence"];
  dayPnl: number | null;
  dayPercent: number | null;
  largestWeight: number | null;
  openTickers: string[];
  contributors: BookImpactContributor[];
  openPositions?: BookImpactPosition[];
  accounts?: BookImpactAccount[];
  unexplainedTickers: string[];
  error: string | null;
  stale: boolean;
  usingFixtures: boolean;
};

export function isBookImpact(value: unknown): value is DashboardBookImpact {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<DashboardBookImpact>;
  return (
    typeof row.asOf === "string" &&
    typeof row.ownerLocked === "boolean" &&
    typeof row.openCount === "number" &&
    Array.isArray(row.openTickers) &&
    row.openTickers.every((ticker) => typeof ticker === "string") &&
    Array.isArray(row.contributors) &&
    row.contributors.every((item) => typeof item?.ticker === "string")
  );
}

const CONTRIBUTOR_CAP = 4;

function unexplainedSet(moves: MoveExplanation[], inBook: Set<string>) {
  const out = new Set<string>();
  for (const move of moves) {
    const ticker = move.ticker.toUpperCase();
    if (!inBook.has(ticker)) continue;
    if (!move.significant) continue;
    if (move.attribution === "unknown") out.add(ticker);
  }
  return out;
}

function openLots(positions: EnrichedPosition[]) {
  return positions.filter((row) => row.status === "open");
}

function byDailyPnl(a: BookImpactPosition, b: BookImpactPosition) {
  const aPnl = a.dayPnl ?? -Infinity;
  const bPnl = b.dayPnl ?? -Infinity;
  if (aPnl !== bPnl) return bPnl - aPnl;
  return a.ticker.localeCompare(b.ticker) || a.side.localeCompare(b.side) || a.id.localeCompare(b.id);
}

export function emptyBookImpact(
  error: string | null = null,
  extra?: Partial<DashboardBookImpact>,
): DashboardBookImpact {
  return {
    asOf: extra?.asOf ?? new Date().toISOString(),
    openCount: 0,
    quotedCount: 0,
    ownerLocked: false,
    persistence: "unavailable",
    dayPnl: null,
    dayPercent: null,
    largestWeight: null,
    openTickers: [],
    contributors: [],
    unexplainedTickers: [],
    error,
    stale: Boolean(error),
    usingFixtures: false,
    ...extra,
  };
}

export function compactBookImpact(
  snapshot: PositionsSnapshot,
  moves: MoveExplanation[] = [],
): DashboardBookImpact {
  if (!Array.isArray(snapshot.positions) || !snapshot.summary) {
    return emptyBookImpact("Position blotter payload was incomplete.");
  }
  const open = openLots(snapshot.positions);
  const openTickers = [...new Set(open.map((row) => row.ticker.toUpperCase()))];
  const inBook = new Set(open.map((row) => row.ticker.toUpperCase()));
  const unexplained = unexplainedSet(moves, inBook);
  const locked = snapshot.ownerLocked;
  const ranked = [...open].sort((a, b) => {
    const aScore = Math.abs(a.dayPnl ?? 0) || Math.abs(a.dayPercent ?? 0);
    const bScore = Math.abs(b.dayPnl ?? 0) || Math.abs(b.dayPercent ?? 0);
    if (bScore !== aScore) return bScore - aScore;
    return a.ticker.localeCompare(b.ticker);
  });
  const positions = ranked.map((row) => ({
    id: row.id,
    ticker: row.ticker.toUpperCase(),
    side: row.side,
    dayPnl: locked ? null : row.dayPnl,
    dayPercent: locked ? null : row.dayPercent,
    unexplained: unexplained.has(row.ticker.toUpperCase()),
  }));

  return {
    asOf: snapshot.asOf,
    openCount: snapshot.summary.openCount,
    quotedCount: snapshot.summary.quotedCount,
    ownerLocked: locked,
    persistence: snapshot.persistence,
    dayPnl: locked ? null : snapshot.summary.dayPnl,
    dayPercent: locked ? null : snapshot.summary.dayPercent,
    largestWeight: locked ? null : snapshot.summary.largestWeight,
    openTickers,
    contributors: positions.slice(0, CONTRIBUTOR_CAP),
    openPositions: [...positions].sort(byDailyPnl),
    unexplainedTickers: [...unexplained],
    error: snapshot.error,
    stale: snapshot.stale,
    usingFixtures: snapshot.usingFixtures,
  };
}

export function attachMovesToBookImpact(
  book: DashboardBookImpact,
  moves: MoveExplanation[] = [],
): DashboardBookImpact {
  const inBook = new Set(
    (book.openTickers?.length
      ? book.openTickers
      : book.contributors.map((row) => row.ticker)
    ).map((ticker) => ticker.toUpperCase()),
  );
  const unexplained = [...unexplainedSet(moves, inBook)];
  const flagged = new Set(unexplained);
  const flag = <T extends BookImpactContributor>(row: T) => ({
    ...row,
    unexplained: flagged.has(row.ticker.toUpperCase()),
  });
  return {
    ...book,
    unexplainedTickers: unexplained,
    contributors: book.contributors.map(flag),
    openPositions: book.openPositions?.map(flag),
    accounts: book.accounts?.map((account) => ({
      ...account,
      contributors: account.contributors.map(flag),
      openPositions: account.openPositions?.map(flag),
    })),
  };
}

export function combineBookImpact(
  snapshots: [PositionsSnapshot, ...PositionsSnapshot[]],
  moves: MoveExplanation[] = [],
): DashboardBookImpact {
  const [first] = snapshots;
  if (first.persistence === "unavailable" || !first.books.length || first.ownerLocked) {
    return compactBookImpact(first, moves);
  }

  const lots = new Map<string, EnrichedPosition[]>();
  const seen = new Set<string>();
  for (const snapshot of snapshots) {
    for (const row of openLots(snapshot.positions)) {
      if (!row.bookId || seen.has(row.id)) continue;
      seen.add(row.id);
      const book = lots.get(row.bookId) ?? [];
      book.push(row);
      lots.set(row.bookId, book);
    }
  }
  const accounts: BookImpactAccount[] = [];
  const combined: EnrichedPosition[] = [];
  for (const account of first.books) {
    // Legacy manually entered lots in linked books remain on Positions so they
    // can be moved, but don't count as broker holdings.
    const positions = (lots.get(account.id) ?? []).filter(
      (row) => account.source !== "snaptrade" || row.source === "snaptrade",
    );
    combined.push(...positions);
    const summary = summarizePositions(positions, first.asOf, account.accountValue);
    const impact = compactBookImpact({ ...first, positions, summary }, moves);
    const usd = positions.every((row) => row.currency === "USD");
    accounts.push({
      id: account.id,
      title: account.title,
      brokerageName: account.brokerageName ?? null,
      openCount: impact.openCount,
      dayPnl: usd ? impact.dayPnl : null,
      dayPercent: usd ? impact.dayPercent : null,
      contributors: usd ? impact.contributors : impact.contributors.map((row) => ({ ...row, dayPnl: null })),
      openPositions: usd
        ? impact.openPositions
        : impact.openPositions?.map((row) => ({ ...row, dayPnl: null })).sort(byDailyPnl),
    });
  }

  // Only use combined account value when every account supplies it. Otherwise
  // use the existing marked-exposure basis for the combined return and weight.
  const nav = first.books.every((account) => account.accountValue != null)
    ? first.books.reduce((sum, account) => sum + account.accountValue!, 0)
    : null;
  const positions = applyWeights(combined, nav);
  const timestamps = snapshots.filter((snapshot) => snapshot.summary.openCount > 0);
  const asOf = timestamps.map((snapshot) => snapshot.asOf).sort()[0] ?? first.asOf;
  const summary = summarizePositions(positions, asOf, nav);
  const impact = compactBookImpact({
    ...first,
    positions,
    summary,
    asOf,
    stale: timestamps.some((snapshot) => snapshot.stale),
    error: snapshots.find((snapshot) => snapshot.error)?.error ?? null,
  }, moves);
  if (positions.some((row) => row.currency !== "USD")) {
    impact.dayPnl = null;
    impact.dayPercent = null;
    impact.largestWeight = null;
    impact.contributors = impact.contributors.map((row) => ({ ...row, dayPnl: null }));
  }
  return { ...impact, accounts, openPositions: undefined };
}
