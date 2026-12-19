import Link from "next/link";
import { reportGenerationLabel } from "@/lib/reports/generation";
import {
  ChevronLeft,
  ChevronDown,
  Download,
  ExternalLink,
  List,
  LockKeyhole,
} from "lucide-react";
import { ReportStatusBadge } from "@/components/reports/ReportStatusBadge";
import {
  formatEdition,
  formatReportStatus,
  formatReportTimestamp,
  formatTradingDate,
  reportSectionId,
} from "@/components/reports/report-format";
import { buildInstitutionalReport } from "@/components/reports/InstitutionalReportView";
import { buttonStyles } from "@/components/ui/Button";
import type {
  FixtureReportDetail,
  FixtureReportSummary,
} from "@/lib/fixtures/reports";

type OutlineItem = {
  id: string;
  title: string;
};

function OutlineLinks({ items }: { items: OutlineItem[] }) {
  return (
    <ol className="mt-2">
      {items.map((item, index) => (
        <li key={item.id}>
          <a
            href={`#${item.id}`}
            className="flex min-h-9 items-baseline gap-2 rounded-[var(--radius-sm)] px-1.5 py-1.5 text-[13px] leading-5 text-[var(--ib-text-secondary)] hover:bg-[var(--ib-surface-hover)] hover:text-[var(--ib-text-primary)] xl:min-h-7 xl:py-1"
          >
            <span
              aria-hidden="true"
              className="shrink-0 font-mono text-[11px] text-[var(--ib-maroon-300)]"
            >
              {String(index + 1).padStart(2, "0")}
            </span>
            {item.title}
          </a>
        </li>
      ))}
    </ol>
  );
}

function MobileOutline({ items }: { items: OutlineItem[] }) {
  return (
    <details className="group rounded-[var(--radius-md)] border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-1)] px-3 xl:hidden">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-[13px] font-semibold text-[var(--ib-text-primary)] marker:hidden">
        <List
          aria-hidden="true"
          className="size-4 text-[var(--ib-maroon-300)]"
        />
        On this page
        <ChevronDown
          aria-hidden="true"
          className="ml-auto size-4 group-open:rotate-180"
        />
      </summary>
      <nav aria-label="Report section outline">
        <OutlineLinks items={items} />
      </nav>
    </details>
  );
}

function ReportMetadata({ report }: { report: FixtureReportDetail }) {
  return (
    <header className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.02em] sm:text-2xl">
          {formatEdition(report.edition)} market brief
        </h1>
        <time
          dateTime={report.tradingDate}
          className="font-mono text-[13px] font-medium"
        >
          <span className="sr-only">Trading date: </span>
          {formatTradingDate(report.tradingDate)}
        </time>
      </div>
      {report.document ? (
        <p className="text-[13px] leading-5 text-[var(--report-ink-secondary)]">
          {report.document.firmName} · Data cutoff{" "}
          <time dateTime={report.document.dataCutoff}>
            {formatReportTimestamp(report.document.dataCutoff)}
          </time>
          {report.document.isDemo ? " · DEMO fixtures — not for trading" : null}
          {" · "}
          {reportGenerationLabel(report.document.generation)}
        </p>
      ) : (
        <p className="text-sm leading-6">{report.headlineSummary}</p>
      )}
      <p className="flex items-start gap-1.5 text-xs leading-5 text-[var(--report-ink-secondary)]">
        <LockKeyhole aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        Archived snapshot · Values and sources do not refresh.
      </p>
    </header>
  );
}

function JobMetadata({ report }: { report: FixtureReportDetail }) {
  return (
    <details
      id="run-metadata"
      className="scroll-mt-20 rounded-[var(--radius-sm)] border border-[var(--report-rule)] bg-[var(--report-paper-inset)] px-3 pb-3 text-xs leading-5"
    >
      <summary className="cursor-pointer pt-3 text-sm font-semibold">
        Generation record &amp; coverage
      </summary>
      <p className="mt-3">
        Report ID: <span className="font-mono">{report.id}</span>
      </p>
      <p>
        Generated{" "}
        <time dateTime={report.completedAt ?? undefined}>
          {formatReportTimestamp(report.completedAt)}
        </time>
      </p>
      {report.document?.generation ? (
        <p>
          Editorial stages completed ·{" "}
          {report.document.generation.completed
            .map((task) => task.replaceAll("_", " "))
            .join(", ") || "none"}
        </p>
      ) : null}
      <p>
        Covered tickers:{" "}
        <span className="font-mono">{report.tickers.join(" · ") || "—"}</span>
      </p>
      {report.job ? (
        <dl className="mt-3 grid grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-4">
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--report-ink-secondary)]">
              Job ID
            </dt>
            <dd className="mt-1 break-all font-mono text-xs text-[var(--report-ink)]">
              {report.job.id}
            </dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--report-ink-secondary)]">
              Job status
            </dt>
            <dd className="mt-1 text-xs font-semibold text-[var(--report-ink)]">
              {formatReportStatus(report.job.status)}
            </dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--report-ink-secondary)]">
              Final stage
            </dt>
            <dd className="mt-1 text-xs font-semibold text-[var(--report-ink)]">
              {formatReportStatus(report.job.stage)}
            </dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--report-ink-secondary)]">
              Last update
            </dt>
            <dd className="mt-1 font-mono text-xs leading-5 text-[var(--report-ink)]">
              <time dateTime={report.job.updatedAt}>
                {formatReportTimestamp(report.job.updatedAt)}
              </time>
            </dd>
          </div>
        </dl>
      ) : (
        <p className="mt-2 text-sm leading-6 text-[var(--report-ink-secondary)]">
          No report-run metadata is attached to this archived record.
        </p>
      )}
    </details>
  );
}

function SameDayEditionNav({ siblings }: { siblings: FixtureReportSummary[] }) {
  if (siblings.length === 0) return null;
  return (
    <nav
      aria-label="Same-day editions"
      className="flex flex-wrap items-center gap-2 text-xs text-[var(--ib-text-secondary)]"
    >
      Other editions:
      {siblings.map((row) => (
        <Link
          key={row.id}
          href={`/reports/${row.id}`}
          className="inline-flex min-h-9 items-center rounded-[var(--radius-sm)] px-1 text-[var(--ib-maroon-300)] hover:underline"
        >
          {formatEdition(row.edition)}
        </Link>
      ))}
    </nav>
  );
}

export function ReportReader({
  report,
  sameDayEditions = [],
}: {
  report: FixtureReportDetail;
  sameDayEditions?: FixtureReportSummary[];
}) {
  const institutional = report.document
    ? buildInstitutionalReport(report.document)
    : null;
  const blocks =
    institutional?.blocks ??
    report.sections.map((section, index) => ({
      id: reportSectionId(section.title, index),
      title: section.title,
      node: (
        <p className="whitespace-pre-wrap text-[15px] leading-7 text-[var(--report-ink-secondary)]">
          {section.body}
        </p>
      ),
    }));
  const outlineItems: OutlineItem[] = [
    ...blocks,
    { id: "citations", title: "Citations" },
    { id: "run-metadata", title: "Generation record & coverage" },
  ];

  return (
    <div className="mx-auto min-w-0 max-w-[860px] space-y-3 xl:max-w-[1160px]">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <Link
          href="/archive"
          className="inline-flex min-h-11 items-center gap-1 text-[13px] font-medium text-[var(--ib-text-secondary)] hover:text-[var(--ib-text-primary)] sm:min-h-9"
        >
          <ChevronLeft aria-hidden="true" className="size-4" />
          Research Archive
        </Link>
        <div className="order-last flex w-full items-center justify-between gap-2 sm:order-none sm:w-auto sm:flex-1">
          <SameDayEditionNav siblings={sameDayEditions} />
          <div className="ml-auto">
            <ReportStatusBadge status={report.status} />
          </div>
        </div>
        {report.pdfAvailable ? (
          <a
            href={`/api/reports/${report.id}/pdf`}
            download
            className={buttonStyles({ variant: "primary", size: "sm" })}
          >
            <Download aria-hidden="true" className="size-4" />
            Download PDF
          </a>
        ) : null}
      </header>

      <MobileOutline items={outlineItems} />

      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_15rem]">
        <article className="min-w-0 space-y-5 rounded-[var(--radius-md)] border border-[var(--report-rule)] bg-[var(--report-paper)] p-4 text-[var(--report-ink)] [overflow-wrap:anywhere] [--ib-focus:var(--report-ink)] sm:p-7">
          <ReportMetadata report={report} />
          {institutional?.snapshot}
          {blocks.map((block, index) => (
            <section
              key={block.id}
              id={block.id}
              aria-labelledby={`${block.id}-heading`}
              className="scroll-mt-20 border-t border-[var(--report-rule)] pt-4"
            >
              <h2
                id={`${block.id}-heading`}
                className="flex items-baseline gap-2 text-lg font-semibold tracking-[-0.01em]"
              >
                <span
                  aria-hidden="true"
                  className="font-mono text-xs text-[var(--report-ink-secondary)]"
                >
                  {String(index + 1).padStart(2, "0")}
                </span>
                {block.title}
              </h2>
              <div className="mt-2">{block.node}</div>
            </section>
          ))}

          <section
            id="citations"
            aria-labelledby="citations-heading"
            className="scroll-mt-20 border-t border-[var(--report-rule)] pt-4"
          >
            <h2
              id="citations-heading"
              className="text-lg font-semibold tracking-[-0.01em] text-[var(--report-ink)]"
            >
              Citations
            </h2>
            {report.citations.length === 0 ? (
              <p className="mt-3 text-sm leading-6 text-[var(--report-ink-secondary)]">
                No external citations are attached to this archived report.
              </p>
            ) : (
              <ol className="mt-4 divide-y divide-[var(--report-rule)] border-y border-[var(--report-rule)]">
                {report.citations.map((citation, index) => (
                  <li
                    key={citation.id}
                    className="grid grid-cols-[2rem_minmax(0,1fr)] gap-2 py-3"
                  >
                    <span className="font-mono text-xs text-[var(--report-ink-secondary)]">
                      [{index + 1}]
                    </span>
                    <a
                      href={citation.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-w-0 items-start gap-1.5 text-sm font-medium leading-6 text-[var(--report-ink)] underline decoration-[var(--report-ink-secondary)] underline-offset-4 hover:decoration-[var(--ib-maroon-650)]"
                    >
                      <span>{citation.label}</span>
                      <ExternalLink
                        aria-hidden="true"
                        className="mt-1 size-3.5 shrink-0"
                      />
                    </a>
                  </li>
                ))}
              </ol>
            )}
          </section>
          <JobMetadata report={report} />
        </article>

        <aside className="terminal-scroll sticky top-16 hidden max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-[var(--radius-md)] border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-1)] p-3 xl:block">
          <div className="flex items-center gap-2">
            <List
              aria-hidden="true"
              className="size-4 text-[var(--ib-maroon-300)]"
            />
            <h2 className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--ib-text-primary)]">
              Report outline
            </h2>
          </div>
          <nav aria-label="Report section outline">
            <OutlineLinks items={outlineItems} />
          </nav>
        </aside>
      </div>
    </div>
  );
}
