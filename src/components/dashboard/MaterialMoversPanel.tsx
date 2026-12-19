"use client";

import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, TrendingDown, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import type { HeatmapMovers } from "@/lib/dashboard/heatmap-movers";
import type { NasdaqMovers } from "@/lib/dashboard/nasdaq-movers";
import { pollWhileVisible } from "@/lib/dashboard/visible-poll";
import { cn } from "@/lib/utils/cn";
import {
  formatPrice,
  formatSignedPercent,
  marketToneClass,
} from "@/lib/utils/format";

const INITIAL_PER_SIDE = 6;
const EXPANSION_SIZE = 10;

export function MaterialMoversPanel({
  movers: heatmapMovers,
  unavailable: heatmapUnavailable,
  selectedSymbol,
  onSelectSymbol,
}: {
  movers?: HeatmapMovers;
  unavailable?: boolean;
  selectedSymbol?: string;
  onSelectSymbol: (ticker: string) => void;
}) {
  const [extraRows, setExtraRows] = useState(0);
  const [scope, setScope] = useState<"Heatmap" | "Nasdaq">("Heatmap");
  const [nasdaq, setNasdaq] = useState<NasdaqMovers>();
  const [nasdaqUnavailable, setNasdaqUnavailable] = useState(false);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState("");
  const useNasdaq = scope === "Nasdaq";
  const filter = useNasdaq ? query.trim().toUpperCase() : "";

  useEffect(() => {
    if (!useNasdaq) return;
    return pollWhileVisible(async (signal) => {
      try {
        const response = await fetch("/api/dashboard/movers", {
          cache: "no-store",
          signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
        });
        if (!response.ok) throw new Error("Nasdaq prices unavailable");
        const result: NasdaqMovers = await response.json();
        if (!signal.aborted) {
          setNasdaq(result);
          setNasdaqUnavailable(false);
        }
      } catch {
        if (!signal.aborted) setNasdaqUnavailable(true);
      }
    }, 120_000);
  }, [useNasdaq, retry]);

  function matches(row: { ticker: string; groups: string[] }) {
    return (
      row.ticker.toUpperCase().includes(filter) ||
      row.groups.some((group) => group.toUpperCase().includes(filter))
    );
  }

  const movers = useNasdaq ? nasdaq : heatmapMovers;
  const unavailable = useNasdaq ? nasdaqUnavailable : heatmapUnavailable;
  const gainers = filter
    ? (movers?.gainers.filter(matches) ?? [])
    : (movers?.gainers ?? []);
  const losers = filter
    ? (movers?.losers.filter(matches) ?? [])
    : (movers?.losers ?? []);
  const other = filter ? (nasdaq?.other.filter(matches) ?? []) : [];
  const rankings = { gainers, losers };
  const gainersRemaining = Math.max(0, gainers.length - INITIAL_PER_SIDE);
  const losersRemaining = Math.max(0, losers.length - INITIAL_PER_SIDE);
  // Split each expansion between the two rankings. Use spare slots on the
  // other side when one ranking runs out.
  const extraGainers = Math.min(
    gainersRemaining,
    Math.max(extraRows / 2, extraRows - losersRemaining),
  );
  const extraLosers = Math.min(losersRemaining, extraRows - extraGainers);
  const visible = {
    gainers: INITIAL_PER_SIDE + extraGainers,
    losers: INITIAL_PER_SIDE + extraLosers,
  };
  const nextRows = Math.min(
    EXPANSION_SIZE,
    gainersRemaining + losersRemaining - extraGainers - extraLosers,
  );

  return (
    <Panel
      id="daily-movers"
      className="scroll-mt-20"
      title="Daily gainers and losers"
      description={
        useNasdaq
          ? "Nasdaq-listed stocks · Regular session change from previous close"
          : "Stocks and ETFs in the sector heatmap · Change from previous close"
      }
      actions={
        <>
          {movers && (
            <span className="font-mono text-[10px] text-[var(--ib-text-muted)]">
              {movers.priced.toLocaleString("en-US")}/
              {movers.total.toLocaleString("en-US")} priced
            </span>
          )}
          <div
            role="group"
            aria-label="Mover universe"
            className="flex gap-1 rounded border border-[var(--ib-border-subtle)] p-0.5"
          >
            {(["Heatmap", "Nasdaq"] as const).map((option) => (
              <Button
                key={option}
                size="sm"
                variant={scope === option ? "secondary" : "ghost"}
                aria-pressed={scope === option}
                onClick={() => {
                  if (option === scope) return;
                  setScope(option);
                  setExtraRows(0);
                }}
              >
                {option}
              </Button>
            ))}
          </div>
        </>
      }
      bodyClassName="p-0"
    >
      <div role="region" aria-label="Daily gainers and losers">
        {unavailable && (
          <p
            role="status"
            className="px-3 py-2 text-xs text-[var(--state-warning)]"
          >
            {movers
              ? "Showing the last successful refresh."
              : useNasdaq
                ? "Nasdaq prices are unavailable."
                : "Heatmap prices are unavailable."}
            {useNasdaq && (
              <Button
                size="sm"
                variant="ghost"
                className="ml-2"
                onClick={() => {
                  setNasdaqUnavailable(false);
                  setRetry((value) => value + 1);
                }}
              >
                Retry
              </Button>
            )}
          </p>
        )}
        {!movers && !unavailable && (
          <p role="status" className="p-4 text-xs text-[var(--ib-text-muted)]">
            {useNasdaq
              ? "Scanning Nasdaq listings and prices…"
              : "Loading heatmap prices…"}
          </p>
        )}
        {movers && (
          <>
            {useNasdaq && (
              <div className="space-y-1.5 border-b border-[var(--ib-border-subtle)] px-3 py-2">
                <input
                  type="search"
                  aria-label="Filter Nasdaq by ticker or company"
                  placeholder="Filter Nasdaq by ticker or company"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setExtraRows(0);
                  }}
                  className="w-full rounded border border-[var(--ib-border-control)] bg-[var(--ib-surface-2)] px-2 py-1.5 text-xs"
                />
                {nasdaq?.incomplete && (
                  <p
                    role="status"
                    className="text-xs text-[var(--state-warning)]"
                  >
                    Some quotes did not load. Rankings use the prices available.
                  </p>
                )}
              </div>
            )}
            <div className="grid divide-y divide-[var(--ib-border-subtle)] sm:grid-cols-2 sm:divide-x sm:divide-y-0">
              {(["gainers", "losers"] as const).map((side) => {
                const up = side === "gainers";
                const Icon = up ? TrendingUp : TrendingDown;
                return (
                  <section key={side} className="min-w-0">
                    <h3
                      className={cn(
                        "flex items-center gap-1.5 bg-[var(--ib-surface-2)] px-3 py-2 font-mono text-[10px] font-semibold uppercase tracking-wider",
                        marketToneClass(up ? 1 : -1),
                      )}
                    >
                      <Icon size={14} aria-hidden="true" />
                      {up ? "Gainers" : "Losers"}
                    </h3>
                    <ol className="divide-y divide-[var(--ib-border-subtle)]">
                      {rankings[side].slice(0, visible[side]).map((row) => (
                        <li key={row.ticker}>
                          <button
                            type="button"
                            aria-label={"Select " + row.ticker}
                            aria-pressed={row.ticker === selectedSymbol}
                            data-chart-symbol={row.ticker}
                            title={row.groups.join(" · ")}
                            onClick={() => onSelectSymbol(row.ticker)}
                            className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 px-3 py-1.5 text-left hover:bg-[var(--ib-surface-hover)] aria-pressed:bg-[var(--ib-surface-selected)]"
                          >
                            <span className="flex flex-wrap items-baseline gap-x-2 font-mono text-[12px] font-semibold">
                              {row.ticker}
                              <span className="text-[10px] font-normal text-[var(--ib-text-muted)]">
                                {formatPrice(row.last, row.ticker)}
                              </span>
                            </span>
                            <span
                              className={cn(
                                "row-span-2 font-mono text-[13px] font-semibold tabular-nums",
                                marketToneClass(row.changePercent),
                              )}
                            >
                              {formatSignedPercent(row.changePercent)}
                            </span>
                            <span className="truncate text-[10px] text-[var(--ib-text-muted)]">
                              {row.groups.join(" · ")}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ol>
                    {!rankings[side].length && (
                      <p className="p-3 text-xs text-[var(--ib-text-muted)]">
                        {filter
                          ? `No matching ${side}.`
                          : `No ${side} among priced symbols.`}
                      </p>
                    )}
                  </section>
                );
              })}
            </div>
            {other.length > 0 && (
              <section
                aria-label="Other matching Nasdaq stocks"
                className="border-t border-[var(--ib-border-subtle)]"
              >
                <h3 className="px-3 py-2 text-xs font-semibold">
                  Unchanged or unpriced
                </h3>
                <ul className="max-h-64 divide-y divide-[var(--ib-border-subtle)] overflow-y-auto">
                  {other.map((row) => (
                    <li key={row.ticker}>
                      <button
                        type="button"
                        data-chart-symbol={row.ticker}
                        aria-pressed={row.ticker === selectedSymbol}
                        onClick={() => onSelectSymbol(row.ticker)}
                        className="flex w-full items-baseline gap-2 px-3 py-2 text-left text-xs hover:bg-[var(--ib-surface-hover)]"
                      >
                        <strong className="font-mono">{row.ticker}</strong>
                        <span className="min-w-0 flex-1 truncate text-[var(--ib-text-muted)]">
                          {row.groups[0]}
                        </span>
                        <span className="shrink-0 font-mono">
                          {row.changePercent === 0 ? "0.00%" : "No daily quote"}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {(nextRows > 0 || extraRows > 0) && (
              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--ib-border-subtle)] px-3 py-2">
                {extraRows > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setExtraRows(0)}
                  >
                    <ChevronUp size={14} aria-hidden="true" />
                    Minimize
                  </Button>
                )}
                {nextRows > 0 && (
                  <Button
                    size="sm"
                    onClick={() =>
                      setExtraRows((rows) => rows + EXPANSION_SIZE)
                    }
                  >
                    <ChevronDown size={14} aria-hidden="true" />
                    Expand by {nextRows}
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </Panel>
  );
}
