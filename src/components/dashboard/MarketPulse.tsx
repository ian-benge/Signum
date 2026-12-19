"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ChevronDown, Gauge } from "lucide-react";
import { PulseCharts } from "@/components/dashboard/chart/DashboardCharts";
import { PulseHistoryChart, usePulseHistory } from "./market-pulse/PulseHistoryChart";
import type { PulseHistoryRange } from "@/lib/market-data/pulse-history";
import { MarketPulseMethodology } from "@/components/dashboard/market-pulse/MarketPulseMethodology";
import { RegimeSpectrum } from "@/components/dashboard/market-pulse/RegimeSpectrum";
import { RiskWatch } from "@/components/dashboard/market-pulse/RiskWatch";
import { ChipToggle } from "@/components/ui/ChipToggle";
import { Skeleton } from "@/components/ui/Skeleton";
import { calculateMarketPulse, filterPulseQuotes, marketPulseRegimeTone, type MarketPulseResult } from "@/lib/market-data/market-pulse";
import type { DashboardBookImpact } from "@/lib/dashboard/book-impact";
import type { NormalizedCalendarEvent, NormalizedQuote } from "@/lib/providers/types";
import { cn } from "@/lib/utils/cn";
import { formatMarketTime } from "@/lib/utils/format";

export type MarketPulseProps = {
  quotes: NormalizedQuote[];
  asOf: string;
  marketSession?: string | null;
  latencyClass?: string | null;
  feedCoverage?: string | null;
  coverageLabel?: string | null;
  breadthSupported?: boolean;
  breadthExplanation?: string | null;
  calendar?: NormalizedCalendarEvent[];
  book: DashboardBookImpact;
  loading?: boolean;
  pulse?: MarketPulseResult;
  compact?: boolean;
};

export function MarketPulseSkeleton() {
  return (
    <section id="market-pulse" aria-label="Loading Market Pulse" className="scroll-mt-20 rounded-[6px] border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-1)]">
      <div className="h-0.5 bg-[var(--ib-border-strong)]" />
      <div className="space-y-4 p-3 sm:p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-2"><Skeleton className="h-3 w-24 max-w-full" /><Skeleton className="h-7 w-56 max-w-full" /><Skeleton className="h-3 w-72 max-w-full" /></div>
          <Skeleton className="h-7 w-24 sm:w-32" />
        </div>
        <Skeleton className="h-44" />
        <div className="grid gap-3 md:grid-cols-2"><Skeleton className="h-52" /><Skeleton className="h-52" /></div>
      </div>
    </section>
  );
}

function freshnessTone(freshness: string) {
  if (freshness === "Fresh") {
    return "text-[var(--state-info)] border-[color-mix(in_oklab,var(--state-info)_30%,var(--ib-border-subtle))]";
  }
  if (freshness === "Stale") {
    return "text-[var(--state-warning)] border-[color-mix(in_oklab,var(--state-warning)_30%,var(--ib-border-subtle))]";
  }
  return "text-[var(--state-warning)] border-[color-mix(in_oklab,var(--state-warning)_30%,var(--ib-border-subtle))]";
}

export function MarketPulse(props: MarketPulseProps) {
  const [range, setRange] = useState<PulseHistoryRange>("1D");
  const history = usePulseHistory(range);
  const [methodologyOpen, setMethodologyOpen] = useState(false);
  const methodologyRef = useRef<HTMLDivElement>(null);
  const pulseQuotes = useMemo(
    () => filterPulseQuotes(props.quotes),
    [props.quotes],
  );
  const computed = useMemo(
    () =>
      props.pulse ??
      calculateMarketPulse({
        quotes: pulseQuotes,
        asOf: props.asOf,
        marketSession: props.marketSession,
        latencyClass: props.latencyClass,
        feedCoverage: props.feedCoverage,
        coverageLabel: props.coverageLabel,
        breadthSupported: props.breadthSupported,
      }),
    [
      props.asOf,
      props.breadthSupported,
      props.coverageLabel,
      props.feedCoverage,
      props.latencyClass,
      props.marketSession,
      props.pulse,
      pulseQuotes,
    ],
  );
  const result = computed;

  useEffect(() => {
    if (!methodologyOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMethodologyOpen(false);
    }
    function onPointer(event: MouseEvent) {
      if (!methodologyRef.current?.contains(event.target as Node)) {
        setMethodologyOpen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointer);
    };
  }, [methodologyOpen]);

  if (props.loading) return <MarketPulseSkeleton />;
  const degraded = result.freshness !== "Fresh" || result.score == null;

  return (
    <section id="market-pulse" aria-labelledby="market-pulse-title" className="min-w-0 scroll-mt-[11.5rem] rounded-[6px] border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-1)]">
      <div
        className={cn(
          "h-0.5 rounded-t-[6px]",
          degraded ? "bg-[var(--state-warning)]" : "bg-[var(--ib-maroon-800)]",
        )}
      />
      <header className="border-b border-[var(--ib-border-subtle)] px-3 py-2 sm:px-4">
        <div className="flex items-start justify-between gap-2 sm:items-center">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <div className="flex items-center gap-2">
              <Gauge aria-hidden="true" className="size-3.5 text-[var(--ib-maroon-300)]" />
              <p id="market-pulse-title" className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--ib-text-muted)]">Market Pulse</p>
            </div>
            <span className={cn("rounded-[3px] border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase", freshnessTone(result.freshness))}>{result.freshness}</span>
            <span
              className="whitespace-nowrap font-mono text-[11px] tabular-nums"
              style={{ color: `var(--market-${marketPulseRegimeTone(result.regime)})` }}
            >
              {result.score == null ? "Score withheld" : `${result.score} / 100`}
            </span>
          </div>
          <div className="flex shrink-0 flex-col-reverse items-end gap-1 sm:flex-row sm:items-center sm:gap-3">
            <time dateTime={result.calculatedAt} className="whitespace-nowrap font-mono text-[10px] tabular-nums text-[var(--ib-text-muted)]">
              {formatMarketTime(result.calculatedAt, true)}
            </time>
            <div className="relative" ref={methodologyRef}>
              <ChipToggle
                pressed={methodologyOpen}
                aria-label="Signal methodology"
                aria-expanded={methodologyOpen}
                aria-controls="market-pulse-methodology"
                onClick={() => setMethodologyOpen((open) => !open)}
                className="normal-case tracking-[0.08em]"
              >
                Methodology
                <ChevronDown
                  aria-hidden="true"
                  className={cn(
                    "size-3.5 transition-transform",
                    methodologyOpen ? "rotate-180" : null,
                  )}
                />
              </ChipToggle>
              {methodologyOpen ? (
                <div
                  id="market-pulse-methodology"
                  className="absolute right-0 top-full z-30 mt-1 max-sm:fixed max-sm:left-3 max-sm:right-3 max-sm:top-28 max-sm:mt-0"
                >
                  <MarketPulseMethodology
                    result={result}
                    onClose={() => setMethodologyOpen(false)}
                  />
                </div>
              ) : null}
            </div>
          </div>
        </div>
        <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3">
          <h2 className="text-[18px] font-semibold tracking-[-0.025em] text-[var(--ib-text-primary)] sm:text-[20px]">{result.regime}</h2>
          <span className="text-[11px] text-[var(--ib-text-muted)]" title="Share of weighted inputs with a matching session">
            {Math.round(result.coverage * 100)}% signal coverage · {result.session} session
          </span>
        </div>
        <p className={cn("mt-0.5 max-w-3xl text-[12px] leading-4 text-[var(--ib-text-secondary)]", props.compact && "line-clamp-2")}>{result.explanation}</p>
      </header>

      <div className="min-w-0 p-3 sm:p-4">
        <RegimeSpectrum result={result}>
          <PulseHistoryChart range={range} setRange={setRange} history={history} liveScore={result.score} liveAt={result.calculatedAt} />
        </RegimeSpectrum>
        {result.excludedSessionCount ? (
          <p className="mt-2.5 flex items-center gap-1.5 text-[10px] text-[var(--state-warning)]">
            <AlertTriangle className="size-3" /> {result.excludedSessionCount} observation
            {result.excludedSessionCount === 1 ? " was" : "s were"} excluded because its session did not match.
          </p>
        ) : null}
        <PulseCharts range={range} history={history} />
      </div>

      <RiskWatch events={props.calendar ?? []} asOf={props.asOf} result={result} book={props.book} />
    </section>
  );
}
