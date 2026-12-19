import type { EarningsReaction } from "./reaction-window";
import type {
  EarningsCalendarEvent,
  EarningsImpliedMove,
  EarningsSession,
} from "./types";
import type { EarningsHistorySnapshot } from "./history-types";
import { mergeHistoricalObservations } from "./history-merge";
import { surpriseAmount } from "./parse";

export type Report = {
  ticker: string;
  companyName: string | null;
  reportDate: string;
  fiscalPeriod: string | null;
  epsEstimate: number | null;
  epsActual: number | null;
  revenueActual?: number | null;
  marketCap: number | null;
  session: EarningsSession;
  move?: EarningsImpliedMove | null;
  reaction?: EarningsReaction;
};
export type EarningsLookup = {
  ticker: string;
  name: string | null;
  reports: Report[];
  forecast: {
    period: string | null;
    estimate: number | null;
    date: string | null;
  } | null;
};
export type EarningsWeek = {
  reports: Report[];
  // The calendar stays Nasdaq-only. A held issuer can trade on another exchange.
  otherReports?: Report[];
  partial: boolean;
};

export function combineReports(rows: Report[]) {
  const byDate = new Map<string, Report>();
  for (const row of rows) {
    const key = row.ticker + ":" + row.reportDate;
    const old = byDate.get(key);
    byDate.set(
      key,
      old
        ? {
            ...row,
            epsEstimate: row.epsEstimate ?? old.epsEstimate,
            epsActual: row.epsActual ?? old.epsActual,
            companyName: row.companyName ?? old.companyName,
            revenueActual: row.revenueActual ?? old.revenueActual,
            marketCap: row.marketCap ?? old.marketCap,
            fiscalPeriod: row.fiscalPeriod ?? old.fiscalPeriod,
            session: row.session === "unknown" ? old.session : row.session,
            move: row.move ?? old.move,
            reaction: row.reaction ?? old.reaction,
          }
        : row,
    );
  }
  return [...byDate.values()];
}

export function calendarWithReports(
  base: EarningsCalendarEvent[],
  reports: Report[],
  today: string,
) {
  const rows = new Map(
    base.map((row) => [row.ticker + ":" + row.reportDate, row]),
  );
  for (const report of combineReports(reports)) {
    const key = report.ticker + ":" + report.reportDate;
    const old = rows.get(key);
    const epsActual = report.epsActual ?? old?.epsActual ?? null;
    const epsEstimate = report.epsEstimate ?? old?.epsEstimate ?? null;
    const session =
      report.session === "unknown"
        ? (old?.session ?? "unknown")
        : report.session;
    const move = report.move ?? old?.impliedMove;
    rows.set(key, {
      id: old?.id ?? "nasdaq:" + key,
      ticker: report.ticker,
      reportDate: report.reportDate,
      companyName: report.companyName ?? old?.companyName ?? null,
      fiscalPeriod: report.fiscalPeriod ?? old?.fiscalPeriod ?? null,
      session,
      reaction: report.reaction,
      epsActual,
      epsEstimate,
      epsSurprise: surpriseAmount(epsActual, epsEstimate),
      revenueActual: report.revenueActual ?? old?.revenueActual ?? null,
      revenueEstimate: old?.revenueEstimate ?? null,
      lastPrice: old?.lastPrice ?? move?.spot ?? null,
      avgVolume: old?.avgVolume ?? null,
      marketCap: report.marketCap ?? old?.marketCap ?? null,
      sources: [...(old?.sources ?? []), "nasdaq"],
      providerTickers: { ...old?.providerTickers, nasdaq: report.ticker },
      quoteStatus: old?.quoteStatus ?? "missing",
      optionsStatus: move
        ? "succeeded"
        : (old?.optionsStatus ?? "skipped_budget"),
      impliedMove: move ?? null,
      confidence: old?.confidence ?? "medium",
      conflicted: old?.conflicted ?? false,
      alternativeReportDate: old?.alternativeReportDate ?? null,
      coverageNotes:
        "Nasdaq earnings calendar and consensus EPS. Upcoming dates may change.",
    });
  }
  return [...rows.values()].map((row) => {
    // Also validate moves received from the hosted snapshot in local-live mode.
    const m = row.impliedMove;
    if (!m) return row;
    const covers =
      m.expiry > row.reportDate ||
      (m.expiry === row.reportDate &&
        (row.session === "bmo" || row.session === "during"));
    return covers &&
      row.reportDate >= today &&
      row.epsActual == null &&
      row.revenueActual == null
      ? row
      : { ...row, impliedMove: null };
  });
}

export function historyWithReports(
  base: EarningsHistorySnapshot | null,
  lookup: EarningsLookup,
): EarningsHistorySnapshot | null {
  if (base?.usingFixtures) return base;
  const reported = lookup.reports.filter((r) => r.epsActual != null);
  if (!reported.length) return base;
  const quarters = mergeHistoricalObservations(
    reported.map((row) => ({
      ...row,
      provider: "nasdaq" as const,
      revenueActual: row.revenueActual ?? null,
      revenueEstimate: null,
      revenueSurprisePercent: null,
      epsSurprisePercent: null,
    })),
  );
  for (const quarter of quarters) {
    const reaction = reported.find(
      (r) => r.reportDate === quarter.reportDate,
    )?.reaction;
    if (reaction) {
      quarter.reaction = reaction;
      quarter.reactionNextPercent = reaction.percent;
    }
  }
  const existing =
    base?.quarters.filter(
      (row) => row.epsActual != null || row.revenueActual != null,
    ) ?? [];
  for (const row of existing) {
    const match = quarters.find(
      (q) => q.reportDate === row.reportDate && row.reportDate != null,
    );
    if (!match) {
      quarters.push(row);
      continue;
    }
    Object.assign(match, {
      session: row.session === "unknown" ? match.session : row.session,
      revenueEstimate: row.revenueEstimate,
      revenueActual: match.revenueActual ?? row.revenueActual,
      revenueGrowthPercent:
        match.revenueGrowthPercent ?? row.revenueGrowthPercent,
      revenueSurprise: row.revenueSurprise,
      revenueSurprisePercent: row.revenueSurprisePercent,
      reactionNextPercent: match.reaction?.percent ?? row.reactionNextPercent,
      reactionFiveDayPercent: row.reactionFiveDayPercent,
      sources: [...match.sources, ...row.sources],
    });
  }
  const empty = {
    configured: false,
    ok: false,
    stale: false,
    fetchedAt: null,
    rowCount: 0,
    error: null,
  };
  return {
    ticker: lookup.ticker,
    companyName: lookup.name ?? base?.companyName ?? null,
    asOf: base?.asOf ?? new Date().toISOString(),
    stale: base?.stale ?? false,
    usingFixtures: false,
    error: null,
    sources: base?.sources ?? {
      finnhub: empty,
      alphaVantage: empty,
      yahoo: empty,
    },
    quarters: quarters
      .sort((a, b) => (b.reportDate ?? "").localeCompare(a.reportDate ?? ""))
      .slice(0, 8),
  };
}
