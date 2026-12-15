"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Panel } from "@/components/ui/Panel";
import type { DashboardBookImpact } from "@/lib/dashboard/book-impact";
import { cn } from "@/lib/utils/cn";
import {
  formatSignedCurrency,
  formatSignedPercent,
  formatMarketTime,
  marketToneClass,
} from "@/lib/utils/format";

function weightLabel(weight: number | null) {
  if (weight == null || !Number.isFinite(weight)) return null;
  // Portfolio weights are already percentage points, including values < 1.
  return `${weight.toFixed(2)}%`;
}

export function BookImpactStrip({
  book,
  onSelectSymbol,
}: {
  book: DashboardBookImpact;
  onSelectSymbol?: (ticker: string) => void;
}) {
  const empty = book.openCount === 0;
  const unavailable = book.persistence === "unavailable";
  const extraUnexplained = book.unexplainedTickers.filter(
    (ticker) =>
      !book.contributors.some((row) => row.ticker.toUpperCase() === ticker.toUpperCase()),
  );
  return (
    <Panel
      id="book-impact"
      title="Book impact"
      className="scroll-mt-20"
      bodyClassName="px-3.5 py-3"
      actions={
        <Link
          href="/positions"
          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--signum-300)] hover:underline"
        >
          Open Positions <ArrowUpRight aria-hidden className="size-3.5" />
        </Link>
      }
    >
      {book.error ? (
        <p className="mb-2 text-[12px] text-[var(--state-warning)]">{book.error}</p>
      ) : null}
      {empty && !book.error ? (
        <p className="text-[12px] text-[var(--ib-text-muted)]">
          {unavailable
            ? "Book unavailable — open Positions after persistence is connected."
            : "No open lots in the active book."}
        </p>
      ) : empty ? null : (
        <div className="min-w-0 space-y-3">
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[11px] text-[var(--ib-text-muted)] sm:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-[1.35fr_1fr_0.7fr_1fr]">
            <div>
              <dt>
                Day P&L
              </dt>
              <dd className={cn("mt-0.5 text-[15px] font-medium tabular-nums", marketToneClass(book.dayPnl))}>
                {book.ownerLocked ? "Locked" : formatSignedCurrency(book.dayPnl, { compact: true })}
              </dd>
            </div>
            <div>
              <dt>
                Day return
              </dt>
              <dd className={cn("mt-0.5 text-[15px] font-medium tabular-nums", marketToneClass(book.dayPercent))}>
                {book.ownerLocked ? "Locked" : formatSignedPercent(book.dayPercent)}
              </dd>
            </div>
            <div>
              <dt>
                Open lots
              </dt>
              <dd className="mt-0.5 text-[15px] font-medium tabular-nums text-[var(--ib-text-primary)]">
                {book.openCount}
              </dd>
            </div>
            <div>
              <dt>
                Max weight
              </dt>
              <dd className="mt-0.5 text-[15px] font-medium tabular-nums text-[var(--ib-text-primary)]">
                {book.ownerLocked ? "Locked" : (weightLabel(book.largestWeight) ?? "—")}
              </dd>
            </div>
          </dl>
          {book.contributors.length || extraUnexplained.length ? (
            <ul className="divide-y divide-[var(--ib-border-subtle)] border-y border-[var(--ib-border-subtle)]">
              {book.contributors.map((row, index) => (
                <li key={`${row.ticker}-${index}`}>
                  <button
                    type="button"
                    onClick={() => onSelectSymbol?.(row.ticker)}
                    className="flex min-h-8 w-full items-center gap-3 py-1.5 text-left hover:bg-[var(--ib-surface-hover)] max-sm:min-h-10"
                    aria-label={`Select ${row.ticker}`}
                  >
                    <span className="min-w-12 text-[13px] font-semibold text-[var(--ib-text-primary)]">
                      {row.ticker}
                    </span>
                    <span className="font-mono text-[10px] uppercase text-[var(--ib-text-muted)]">
                      {row.side}
                    </span>
                    {row.unexplained ? <Badge tone="warn">Unexplained</Badge> : null}
                    <span className={cn("ml-auto text-xs tabular-nums", marketToneClass(row.dayPnl))}>
                      {book.ownerLocked ? "—" : formatSignedCurrency(row.dayPnl, { compact: true })}
                    </span>
                    <span className={cn("w-16 text-right text-xs tabular-nums", marketToneClass(row.dayPercent))}>
                      {book.ownerLocked ? "—" : formatSignedPercent(row.dayPercent)}
                    </span>
                  </button>
                </li>
              ))}
              {extraUnexplained.map((ticker) => (
                <li key={`unexplained-${ticker}`}>
                  <button
                    type="button"
                    onClick={() => onSelectSymbol?.(ticker)}
                    className="inline-flex items-center gap-1.5 rounded-[3px] border border-[color-mix(in_oklab,var(--state-warning)_38%,var(--ib-border-subtle))] bg-[var(--ib-surface-2)] px-2 py-1"
                    aria-label={`Select ${ticker}`}
                  >
                    <span className="font-mono text-[11px] font-semibold text-[var(--ib-text-primary)]">
                      {ticker}
                    </span>
                    <Badge tone="warn">Unexplained</Badge>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[12px] text-[var(--ib-text-muted)]">
              No open lots in the active book.
            </p>
          )}
        </div>
      )}
      {!unavailable ? (
        <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ib-text-muted)]">
          {book.stale && <span className="text-[var(--state-warning)]">Stale ·</span>}
          {book.usingFixtures ? "Demo fixture" : "Cached marks"} · {formatMarketTime(book.asOf)}
          {book.unexplainedTickers.length > 0 && (
            <span className="ml-auto text-[var(--state-warning)]">{book.unexplainedTickers.length} unexplained</span>
          )}
        </p>
      ) : null}
    </Panel>
  );
}
