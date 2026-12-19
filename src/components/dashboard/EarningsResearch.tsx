"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { HistoricalQuarter } from "@/lib/market-data/earnings/history-types";
import type { EarningsCalendarEvent } from "@/lib/market-data/earnings/types";
import type { EarningsLookup } from "@/lib/market-data/earnings/reports";
import type { RevenueGuidance } from "@/lib/market-data/earnings/revenue-guidance";
import { calendarDayDiff } from "@/lib/market-data/earnings/window";
import { formatSignedPercent } from "@/lib/utils/format";
import { cn } from "@/lib/utils/cn";
import { EarningsReactionValue } from "./EarningsReactionValue";

const muted = "text-[var(--ib-text-muted)]";
const border = "border border-[var(--ib-border-subtle)] rounded-[4px]";
const control =
  border +
  " p-1.5 hover:bg-[var(--ib-surface-hover)] disabled:opacity-30 disabled:cursor-default";
const metrics = ["EPS", "Revenue", "Stock move"] as const;
type Metric = (typeof metrics)[number];
type Quarter = HistoricalQuarter & { reportDate: string };

function money(n: number | null | undefined, compact = false) {
  if (n == null || !Number.isFinite(n)) return "—";
  const scale =
    compact && Math.abs(n) >= 1e9
      ? 1e9
      : compact && Math.abs(n) >= 1e6
        ? 1e6
        : 1;
  return (
    (n < 0 ? "−$" : "$") +
    (Math.abs(n) / scale).toFixed(2) +
    (scale === 1e9 ? "B" : scale === 1e6 ? "M" : "")
  );
}
function dateLabel(iso: string) {
  return new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}
function range(g: RevenueGuidance) {
  return (
    money(g.low, true) + (g.low === g.high ? "" : " – " + money(g.high, true))
  );
}

function useOutlooks(ticker: string) {
  const [result, setResult] = useState<RevenueGuidance[] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(
      "/api/dashboard/earnings/guidance?ticker=" + encodeURIComponent(ticker),
      {
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(15000),
        ]),
      },
    )
      .then(async (response) => (response.ok ? await response.json() : []))
      .then((value) => {
        if (!controller.signal.aborted)
          setResult(Array.isArray(value) ? value : []);
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult([]);
      });
    return () => controller.abort();
  }, [ticker]);
  return result;
}

// A release usually guides the quarter reported at the following announcement.
// Never carry guidance forward across a missing quarter.
export function guidanceFor(
  rows: RevenueGuidance[],
  target: string | null,
  prior: string | undefined,
  today: string,
) {
  return rows.find((g) => {
    if (prior && Math.abs(calendarDayDiff(prior, g.issued)) > 4) return false;
    const gap = calendarDayDiff(g.issued, target ?? today);
    return target
      ? gap >= 55 && gap <= 125
      : Boolean(prior) && gap >= 0 && gap <= 125;
  });
}

function tint(value: number | null) {
  return value == null || value === 0
    ? ""
    : value > 0
      ? "text-[var(--market-positive)]"
      : "text-[var(--market-negative)]";
}

function HistoricalChart({
  quarters,
  selected,
  choose,
}: {
  quarters: Quarter[];
  selected: string | null;
  choose: (date: string) => void;
}) {
  const [metric, setMetric] = useState<Metric>("EPS");
  const format = (value: number | null) =>
    metric === "Stock move"
      ? formatSignedPercent(value, 2)
      : money(value, metric === "Revenue");
  const points = [...quarters].reverse().map((q) => ({
    date: q.reportDate,
    label: q.fiscalPeriod ?? q.reportDate.slice(0, 7),
    actual:
      metric === "EPS"
        ? q.epsActual
        : metric === "Revenue"
          ? q.revenueActual
          : q.reactionNextPercent,
    estimate:
      metric === "EPS"
        ? q.epsEstimate
        : metric === "Revenue"
          ? q.revenueEstimate
          : null,
  }));
  const values = points
    .flatMap((p) => [p.actual, p.estimate])
    .filter((n): n is number => n != null && Number.isFinite(n));
  const top = Math.max(0, ...values),
    bottom = Math.min(0, ...values);
  const span = top - bottom || 1;
  const zero = (top / span) * 100;
  const hasEstimate = points.some((p) => p.estimate != null);
  return (
    <div className={cn(border, "p-2.5")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1" role="group" aria-label="History metric">
          {metrics.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={metric === name}
              onClick={() => setMetric(name)}
              className={cn(
                "rounded px-2 py-1 text-[11px]",
                name === metric
                  ? "bg-[var(--ib-surface-3)] font-semibold"
                  : muted,
              )}
            >
              {name}
            </button>
          ))}
        </div>
        <div className={cn(muted, "flex gap-3 text-[10px]")}>
          {hasEstimate && (
            <span>
              <span className="inline-block size-2 rounded-[1px] bg-[var(--ib-text-muted)] opacity-55" />{" "}
              Estimate
            </span>
          )}
          <span>
            <span className="inline-block size-2 rounded-[1px] bg-[var(--market-positive)]" />{" "}
            {metric === "Stock move" ? "Session return" : "Actual"}
          </span>
        </div>
      </div>
      {values.length ? (
        <div
          className="mt-2 flex gap-1 overflow-x-auto"
          role="group"
          aria-label={metric + " history"}
        >
          {points.map((p) => {
            const label =
              dateLabel(p.date) +
              " · " +
              metric +
              " " +
              format(p.actual) +
              (p.estimate == null ? "" : " · Est. " + format(p.estimate));
            const delta = p.actual == null ? 0 : p.actual - (p.estimate ?? 0);
            return (
              <button
                type="button"
                key={p.date}
                aria-label={label}
                aria-pressed={selected === p.date}
                title={label}
                onClick={() => choose(p.date)}
                className={cn(
                  "min-w-[64px] flex-1 rounded py-2 text-center font-mono text-[10px] hover:bg-[var(--ib-surface-hover)]",
                  selected === p.date && "bg-[var(--ib-surface-selected)]",
                )}
              >
                <span className={cn("font-semibold", tint(delta))}>
                  {format(p.actual)}
                </span>
                <span className="relative my-2 block h-24">
                  <span
                    className="absolute inset-x-0 h-px bg-[var(--ib-border-control)]"
                    style={{ top: zero + "%" }}
                  />
                  {[p.estimate, p.actual].map((value, i) =>
                    value == null || value === 0 ? null : (
                      <span
                        key={i}
                        className={cn(
                          "absolute w-[22%] max-w-5 rounded-[1px]",
                          i === 0
                            ? "bg-[var(--ib-text-muted)] opacity-55"
                            : delta < 0
                              ? "bg-[var(--market-negative)]"
                              : delta > 0
                                ? "bg-[var(--market-positive)]"
                                : "bg-[var(--ib-text-primary)]",
                        )}
                        style={{
                          height: (Math.abs(value) / span) * 100 + "%",
                          top: ((top - Math.max(value, 0)) / span) * 100 + "%",
                          ...(i === 0
                            ? { right: "51%" }
                            : hasEstimate
                              ? { left: "51%" }
                              : { left: "50%", transform: "translateX(-50%)" }),
                        }}
                      />
                    ),
                  )}
                </span>
                <span className={muted}>{p.label}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <p className={cn(muted, "py-5 text-center text-xs")}>
          No {metric.toLowerCase()} available for these reports.
        </p>
      )}
    </div>
  );
}

export function EarningsResearch({
  lookup,
  quarters,
  upcoming,
  today,
  clear,
}: {
  lookup: EarningsLookup;
  quarters: HistoricalQuarter[];
  upcoming: EarningsCalendarEvent | null;
  today: string;
  clear: () => void;
}) {
  const [chosen, choose] = useState<string | null>(null);
  const guidance = useOutlooks(lookup.ticker);
  const past = quarters
    .filter((q): q is Quarter =>
      Boolean(
        q.reportDate &&
        q.reportDate <= today &&
        (q.epsActual != null || q.revenueActual != null),
      ),
    )
    .sort((a, b) => b.reportDate.localeCompare(a.reportDate));
  const index = past.findIndex((q) => q.reportDate === chosen);
  const current = past[index];
  const forecast = lookup.forecast;
  const reportDate =
    current?.reportDate ?? forecast?.date ?? upcoming?.reportDate ?? null;
  const period =
    current?.fiscalPeriod ??
    (current ? null : (forecast?.period ?? upcoming?.fiscalPeriod));
  const estimate = current
    ? current.epsEstimate
    : (forecast?.estimate ?? upcoming?.epsEstimate);
  const revEstimate = current
    ? current.revenueEstimate
    : upcoming?.revenueEstimate;
  const guided = guidanceFor(
    guidance ?? [],
    reportDate,
    past[index + 1]?.reportDate,
    today,
  );
  const issued =
    current &&
    guidance?.find(
      (g) => Math.abs(calendarDayDiff(g.issued, current.reportDate)) <= 4,
    );
  const session =
    current?.reaction?.session ?? current?.session ?? upcoming?.session;
  const timing =
    session === "bmo"
      ? "Before open"
      : session === "amc"
        ? "After close"
        : session === "during"
          ? "During session"
          : null;
  return (
    <section
      aria-label={lookup.ticker + " earnings research"}
      className="space-y-3"
    >
      <div className="flex items-center gap-2">
        <strong className="font-mono text-sm" data-chart-symbol={lookup.ticker}>
          {lookup.ticker}
        </strong>
        <span className={cn(muted, "truncate text-[11px]")}>{lookup.name}</span>
        <button
          type="button"
          onClick={clear}
          className={cn(control, "ml-auto shrink-0 text-[11px]")}
        >
          Full calendar
        </button>
      </div>
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          className={control}
          disabled={!past[index + 1]}
          onClick={() => choose(past[index + 1].reportDate)}
          aria-label="Previous earnings report"
        >
          <ChevronLeft className="size-4" />
        </button>
        <div aria-live="polite" className="text-center">
          <p className={cn(muted, "text-[10px] uppercase tracking-wider")}>
            {current ? "Reported" : "Next earnings · Estimated date"}
          </p>
          <h3 className="font-semibold text-[15px]">
            {reportDate ? dateLabel(reportDate) : "Date pending"}
          </h3>
          <p className={cn(muted, "text-[11px]")}>
            {[period ? "Quarter ending " + period : null, timing]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <button
          type="button"
          className={control}
          disabled={!current}
          onClick={() => choose(past[index - 1]?.reportDate ?? null)}
          aria-label="Next earnings report"
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
      <dl
        className={cn(
          border,
          "grid grid-cols-2 gap-3 bg-[var(--ib-surface-inset)] p-3 text-[12px] tabular-nums",
        )}
      >
        <div>
          <dt className={muted}>
            {current ? "EPS actual / estimate" : "EPS estimate"}
          </dt>
          <dd className="font-semibold">
            {current ? money(current.epsActual) + " / " : ""}
            {money(estimate)}
          </dd>
        </div>
        <div>
          <dt className={muted}>
            {current ? "Revenue actual" : "Revenue estimate"}
          </dt>
          <dd className="font-semibold">
            {money(current ? current.revenueActual : revEstimate, true)}
            {current && revEstimate != null && (
              <span className={muted}>
                {" "}
                vs. {money(revEstimate, true)} est.
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt className={muted}>Company revenue guidance</dt>
          <dd className="font-semibold">
            {guided
              ? range(guided)
              : guidance === null
                ? "Checking filings…"
                : "Unavailable"}
          </dd>
          {guided && (
            <dd>
              <a
                href={guided.source}
                target="_blank"
                rel="noreferrer"
                className="text-[10px] underline underline-offset-2"
              >
                Issued {dateLabel(guided.issued)}
              </a>
            </dd>
          )}
        </div>
        <div>
          <dt className={muted}>
            {current ? "Stock move" : "Options-implied move"}
          </dt>
          <dd className="font-semibold">
            {current ? (
              current.reaction ? (
                <EarningsReactionValue reaction={current.reaction} />
              ) : (
                formatSignedPercent(current.reactionNextPercent, 2)
              )
            ) : upcoming?.impliedMove ? (
              "±" + upcoming.impliedMove.percent.toFixed(1) + "%"
            ) : (
              "—"
            )}
          </dd>
          <dd className={cn(muted, "text-[10px]")}>
            {current?.reaction
              ? dateLabel(current.reaction.date)
              : !current && upcoming?.impliedMove
                ? "Through " + upcoming.impliedMove.expiry
                : ""}
          </dd>
        </div>
      </dl>
      {issued && (
        <p className="text-[11px]">
          Next-quarter revenue guidance issued at this report{" "}
          <a
            className="underline"
            target="_blank"
            rel="noreferrer"
            href={issued.source}
          >
            {range(issued)}
          </a>
        </p>
      )}
      {past.length ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-[12px] font-semibold">
              {lookup.ticker} earnings history
            </h4>
            {current && (
              <button
                className={cn(control, "text-[11px]")}
                type="button"
                onClick={() => choose(null)}
              >
                Upcoming report
              </button>
            )}
          </div>
          <HistoricalChart quarters={past} selected={chosen} choose={choose} />
          <div className="overflow-x-auto">
            <table className="w-full text-right text-[11px] tabular-nums">
              <thead className={muted}>
                <tr>
                  <th className="text-left">Reported</th>
                  <th>EPS act / est</th>
                  <th>Revenue</th>
                  <th>Stock move</th>
                </tr>
              </thead>
              <tbody>
                {past.map((row) => (
                  <tr
                    key={row.reportDate}
                    className={cn(
                      "border-t border-[var(--ib-border-subtle)]",
                      row === current && "bg-[var(--ib-surface-selected)]",
                    )}
                  >
                    <td className="text-left">
                      <button
                        className="whitespace-nowrap py-2 hover:underline"
                        type="button"
                        onClick={() => choose(row.reportDate)}
                      >
                        {dateLabel(row.reportDate)}
                      </button>
                    </td>
                    <td className="whitespace-nowrap">
                      {money(row.epsActual)} / {money(row.epsEstimate)}
                    </td>
                    <td>{money(row.revenueActual, true)}</td>
                    <td>
                      {row.reaction ? (
                        <EarningsReactionValue reaction={row.reaction} />
                      ) : (
                        formatSignedPercent(row.reactionNextPercent, 2)
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className={cn(muted, "text-xs")}>No dated results available yet.</p>
      )}
      <p className={cn(muted, "text-[10px] leading-4")}>
        EPS follows the calendar provider’s reporting basis and can differ from
        company figures. Guidance comes from quarterly outlooks in SEC filings.
        Stock moves cover the first regular session after earnings.
      </p>
    </section>
  );
}
