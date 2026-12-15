import Link from "next/link";
import { ArrowUpRight, ChevronDown, SearchX } from "lucide-react";
import { ReportStatusBadge } from "@/components/reports/ReportStatusBadge";
import {
  formatEdition,
  formatReportTimestamp,
  formatTradingDate,
} from "@/components/reports/report-format";
import { buttonStyles } from "@/components/ui/Button";
import type { FixtureReportSummary } from "@/lib/fixtures/reports";

function EmptyArchive({ hasFilters }: { hasFilters: boolean }) {
  return (
    <section className="rounded-[var(--radius-md)] border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-1)] px-5 py-10 text-center">
      <SearchX
        aria-hidden="true"
        className="mx-auto size-6 text-[var(--ib-text-muted)]"
      />
      <h2 className="mt-3 text-base font-semibold">
        {hasFilters
          ? "No reports match these filters"
          : "No archived reports are available"}
      </h2>
      <p className="mt-1 text-sm text-[var(--ib-text-secondary)]">
        {hasFilters
          ? "Try another ticker or widen the trading date range."
          : "Completed and partial reports will appear here."}
      </p>
      {hasFilters ? (
        <Link
          href="/archive"
          className={buttonStyles({ variant: "primary", className: "mt-4" })}
        >
          Reset archive filters
        </Link>
      ) : null}
    </section>
  );
}

function ArchiveRow({ report }: { report: FixtureReportSummary }) {
  const edition = formatEdition(report.edition);
  const date = formatTradingDate(report.tradingDate);
  const moreTickers = report.tickers.length - 5;
  return (
    <li className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 px-3 py-3 transition-colors hover:bg-[var(--ib-surface-hover)] focus-within:bg-[var(--ib-surface-hover)] sm:grid-cols-[10.5rem_minmax(0,1fr)_auto]">
      <h3>
        <Link
          href={`/reports/${report.id}`}
          aria-label={`Open ${edition} report for ${date}`}
          className="group inline-flex min-h-11 flex-col justify-center gap-0.5 rounded-[var(--radius-sm)]"
        >
          <span className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--ib-maroon-300)] group-hover:underline">
            {edition}
            <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0" />
          </span>
          <time
            dateTime={report.tradingDate}
            className="font-mono text-xs text-[var(--ib-text-secondary)]"
          >
            {date}
          </time>
        </Link>
      </h3>
      <div className="col-span-full min-w-0 sm:col-span-1 sm:col-start-2 sm:row-start-1">
        <details className="group">
          <summary className="flex cursor-pointer list-none items-start gap-2 rounded-[var(--radius-sm)] text-[13px] leading-5 marker:hidden">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span className="line-clamp-2 group-open:line-clamp-none">
                {report.headlineSummary}
              </span>
              {report.tickers.length > 0 ? (
                <span className="mt-1.5 block font-mono text-xs leading-5 text-[var(--ib-text-secondary)]">
                  <span className="sr-only">Coverage: </span>
                  {report.tickers.slice(0, 5).join(" · ")}
                  {moreTickers > 0 ? (
                    <>
                      <span className="group-open:hidden">
                        {" "}
                        · +{moreTickers}
                      </span>
                      <span className="hidden group-open:inline">
                        {" "}
                        · {report.tickers.slice(5).join(" · ")}
                      </span>
                    </>
                  ) : null}
                </span>
              ) : null}
            </span>
            <ChevronDown
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-[var(--ib-text-muted)] group-open:rotate-180"
            />
          </summary>
          <p className="mt-2 font-mono text-xs text-[var(--ib-text-secondary)] [overflow-wrap:anywhere]">
            Report ID: {report.id}
          </p>
          <p className="mt-1 text-xs text-[var(--ib-text-secondary)]">
            Generated{" "}
            <time dateTime={report.completedAt ?? undefined}>
              {formatReportTimestamp(report.completedAt)}
            </time>
          </p>
        </details>
      </div>
      <div className="col-start-2 row-start-1 text-right sm:col-start-3">
        <ReportStatusBadge status={report.status} />
      </div>
    </li>
  );
}

export function ArchiveResults({
  reports,
  hasFilters,
}: {
  reports: FixtureReportSummary[];
  hasFilters: boolean;
}) {
  if (!reports.length) return <EmptyArchive hasFilters={hasFilters} />;
  return (
    <section
      aria-labelledby="archive-results-heading"
      className="min-w-0 rounded-[var(--radius-md)] border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-1)]"
    >
      <header className="flex items-center justify-between gap-3 border-b border-[var(--ib-border-subtle)] px-3 py-2.5">
        <h2 id="archive-results-heading" className="text-sm font-semibold">
          Archived research
        </h2>
        <span
          role="status"
          className="font-mono text-xs text-[var(--ib-text-secondary)]"
        >
          {reports.length} {reports.length === 1 ? "report" : "reports"} shown
        </span>
      </header>
      <ul className="divide-y divide-[var(--ib-border-subtle)]">
        {reports.map((report) => (
          <ArchiveRow key={report.id} report={report} />
        ))}
      </ul>
    </section>
  );
}
