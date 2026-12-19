"use client";

import { useMemo, useState } from "react";
import { useDashboardEarnings } from "../DashboardEarningsProvider";
import type { DashboardBookImpact } from "@/lib/dashboard/book-impact";
import { remainingBookEarnings } from "@/lib/market-data/earnings/book-week";
import { CalendarClock, ChevronRight, BriefcaseBusiness } from "lucide-react";
import type { MarketPulseResult } from "@/lib/market-data/market-pulse";
import { selectUpcomingUsdHighImpactRisks } from "@/lib/market-data/next-risk";
import type { NormalizedCalendarEvent } from "@/lib/providers/types";
import { formatMarketDateTime } from "@/lib/utils/format";

function countdown(target: string, base: string) {
  const milliseconds = Date.parse(target) - Date.parse(base);
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return null;
  const minutes = Math.floor(milliseconds / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  return days
    ? `${days}d ${hours}h`
    : hours
      ? `${hours}h ${mins}m`
      : `${mins}m`;
}

const sessionLabel = {
  bmo: "Before open",
  during: "During session",
  amc: "After close",
  unknown: "Time unconfirmed",
};

const heading =
  "flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--ib-text-muted)]";
const calendarLink =
  "inline-flex items-center gap-0.5 py-1 text-[11px] text-[var(--ib-text-secondary)] hover:text-[var(--ib-text-primary)]";
const empty = "mt-2 text-xs leading-5 text-[var(--ib-text-secondary)]";
const dayLabel = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

function BookEarnings({ book }: { book: DashboardBookImpact }) {
  const { calendar, data, fetchError, today, now, loading } =
    useDashboardEarnings();
  const week = calendar?.value;
  const reports = useMemo(
    () => [
      ...(data?.events ?? []),
      ...(week?.reports ?? []),
      ...(week?.otherReports ?? []),
    ],
    [week, data],
  );
  if (
    book.ownerLocked ||
    book.persistence === "unavailable" ||
    (book.error && !book.openTickers.length)
  )
    return (
      <p className={empty}>Holdings unavailable. Earnings risk is unknown.</p>
    );
  if (!book.openTickers.length)
    return <p className={empty}>No open positions.</p>;
  const events = remainingBookEarnings(book.openTickers, reports, now);
  const completeWeek = week && !week.partial && !calendar?.failed;
  const usableSnapshot =
    data && data.source !== "unavailable" && !data.stale && !fetchError;
  if (!events.length) {
    if (!completeWeek && (loading || !calendar))
      return <p className={empty}>Checking this week’s earnings…</p>;
    if (!completeWeek && !usableSnapshot && !week)
      return (
        <p className={empty}>Earnings calendar unavailable. Risk is unknown.</p>
      );
    return (
      <p className={empty}>
        {completeWeek && !book.error
          ? "No remaining earnings scheduled for open positions this week."
          : "No matching reports found. Coverage is incomplete."}
      </p>
    );
  }
  return (
    <>
      <ul className="mt-2 space-y-1.5">
        {events.map((event) => (
          <li
            key={event.ticker}
            className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs"
          >
            <span
              className="font-mono font-semibold"
              data-chart-symbol={event.ticker}
            >
              {event.ticker}
            </span>
            <time
              dateTime={event.reportDate}
              className={
                event.reportDate === today
                  ? "text-[var(--state-warning)]"
                  : "text-[var(--ib-text-secondary)]"
              }
            >
              {event.reportDate === today
                ? "Today"
                : dayLabel.format(new Date(event.reportDate))}
            </time>
            <span className="text-[11px] text-[var(--ib-text-muted)]">
              {sessionLabel[event.session]}
            </span>
          </li>
        ))}
      </ul>
      {(!completeWeek || book.error) && (
        <p className="mt-1 text-[11px] text-[var(--state-warning)]">
          Coverage may be incomplete.
        </p>
      )}
    </>
  );
}

export function RiskWatch({
  events,
  asOf,
  result,
  book,
}: {
  events: NormalizedCalendarEvent[];
  asOf: string;
  result: MarketPulseResult;
  book: DashboardBookImpact;
}) {
  const [showAll, setShowAll] = useState(false);
  const risks = selectUpcomingUsdHighImpactRisks(events, asOf);
  const ratesDriver = result.drivers.find((driver) => driver.id === "rates");
  const ratesSensitive = Math.abs(ratesDriver?.contribution ?? 0) >= 2.5;

  return (
    <footer className="grid divide-y divide-[var(--ib-border-subtle)] rounded-b-[6px] border-t border-[var(--ib-border-subtle)] bg-[var(--ib-surface-inset)] md:grid-cols-2 md:divide-x md:divide-y-0">
      <section aria-label="Next risk" className="min-w-0 px-3 py-3 sm:px-4">
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <h3 className={heading}>
            <CalendarClock className="size-3.5" aria-hidden />
            Next risk · USD high-impact
          </h3>
          <a href="#catalyst-calendar" className={calendarLink}>
            Catalyst calendar <ChevronRight className="size-3" />
          </a>
        </div>
        {risks.length ? (
          <>
            {ratesSensitive && (
              <p className="mt-1 text-[11px] text-[var(--state-warning)]">
                Rates-sensitive session
              </p>
            )}
            <ul className="mt-2 space-y-2">
              {risks.slice(0, showAll ? undefined : 3).map((event) => (
                <li
                  key={event.id}
                  className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs"
                >
                  <span className="font-medium" title={event.providerName}>
                    {event.title}
                  </span>
                  <span className="flex flex-wrap gap-x-2 text-[11px] tabular-nums text-[var(--ib-text-muted)]">
                    <time dateTime={event.scheduledAt}>
                      {formatMarketDateTime(event.scheduledAt)}
                    </time>
                    <span className="text-[var(--ib-text-secondary)]">
                      in {countdown(event.scheduledAt, asOf)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
            {risks.length > 3 && (
              <button
                type="button"
                aria-expanded={showAll}
                className={calendarLink + " mt-1 hover:underline"}
                onClick={() => setShowAll(!showAll)}
              >
                {showAll
                  ? "Show fewer"
                  : `Show ${risks.length - 3} more events`}
              </button>
            )}
          </>
        ) : (
          <p className={empty}>
            No high-impact USD event scheduled in the catalyst window.
          </p>
        )}
      </section>
      <section
        aria-label="Book earnings this week"
        className="min-w-0 px-3 py-3 sm:px-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <h3 className={heading}>
            <BriefcaseBusiness className="size-3.5" aria-hidden />
            Book earnings · This week
          </h3>
          <a href="#earnings-calendar" className={calendarLink}>
            Earnings calendar <ChevronRight className="size-3" />
          </a>
        </div>
        <BookEarnings book={book} />
      </section>
    </footer>
  );
}
