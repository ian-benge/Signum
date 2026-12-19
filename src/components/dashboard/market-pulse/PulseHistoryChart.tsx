"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { pollWhileVisible } from "@/lib/dashboard/visible-poll";
import {
  pulseAreaPath,
  pulseLinePath,
  shouldOverlayLivePulse,
} from "@/components/dashboard/market-pulse/pulse-path-geometry";
import {
  PULSE_HISTORY_RANGES,
  regularSessionStamps,
  tradingDateKey,
  type PulseBenchmark,
  type PulseHistoryPoint,
  type PulseHistoryRange,
} from "@/lib/market-data/pulse-history";
import { formatMarketDateTime, formatMarketTime } from "@/lib/utils/format";
import { cn } from "@/lib/utils/cn";

const RANGE_COPY: Record<PulseHistoryRange, string> = {
  "1D": "Intraday",
  WTD: "Week to date",
  MTD: "Month to date",
  "3M": "Three months",
  "6M": "Six months",
  "1Y": "One year",
};

const UP = "var(--market-positive)";
const DOWN = "var(--market-negative)";

type HistoryResponse = {
  benchmarks?: Record<"SPY" | "QQQ", PulseBenchmark>;
  source?: string;
  points?: PulseHistoryPoint[];
};

function pointX(index: number, count: number, width: number) {
  if (count <= 1) return width;
  return (index / (count - 1)) * width;
}

function sessionPointX(at: string, width: number, axisDay?: string) {
  const day = axisDay ?? tradingDateKey(at);
  const stamps = regularSessionStamps(day, "5m");
  if (stamps.length < 2) return 0;
  const open = Date.parse(stamps[0]!);
  const last = Date.parse(stamps.at(-1)!);
  const span = last - open;
  if (span <= 0) return 0;
  return Math.min(width, Math.max(0, ((Date.parse(at) - open) / span) * width));
}

function pointY(score: number, height: number, min: number, max: number) {
  const span = Math.max(max - min, 1);
  return height - ((score - min) / span) * height;
}

function pulseDomain(scores: number[]) {
  if (!scores.length) return { min: 40, max: 60 };
  const low = Math.min(...scores);
  const high = Math.max(...scores);
  return { min: Math.max(0, low - 10), max: Math.min(100, high + 10) };
}

const EMPTY_POINTS: PulseHistoryPoint[] = [];

export function usePulseHistory(range: PulseHistoryRange) {
  const [response, setResponse] = useState<{
    range: PulseHistoryRange;
    payload: HistoryResponse;
    failed?: boolean;
  }>();
  useEffect(() => {
    return pollWhileVisible(
      async (signal) => {
        try {
          const response = await fetch(
            `/api/market/pulse-history?range=${range}`,
            {
              cache: "no-store",
              signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
            },
          );
          if (!response.ok) throw new Error("history unavailable");
          const payload = (await response.json()) as HistoryResponse;
          if (signal.aborted) return;
          setResponse({ range, payload });
        } catch {
          if (!signal.aborted)
            setResponse((previous) => ({
              range,
              payload: previous?.range === range ? previous.payload : {},
              failed: true,
            }));
        }
      },
      range === "1D" || range === "WTD" ? 45_000 : 180_000,
    );
  }, [range]);

  const current = response?.range === range ? response : undefined;
  return {
    points: current?.payload.points ?? EMPTY_POINTS,
    benchmarks: current?.payload.benchmarks,
    mock: current?.payload.source === "fixtures",
    failed: !!current?.failed,
    loading: !current,
  };
}

export function PulseHistoryChart({
  liveScore,
  liveAt,
  range,
  setRange,
  history,
}: {
  liveScore: number | null;
  liveAt: string;
  range: PulseHistoryRange;
  setRange: (range: PulseHistoryRange) => void;
  history: ReturnType<typeof usePulseHistory>;
}) {
  const { points, failed, loading } = history;
  const [hover, setHover] = useState<number | null>(null);
  const gradientId = useId().replaceAll(":", "");
  const series = useMemo(() => {
    const next = [...points];
    const last = next.at(-1);
    if (
      liveScore != null &&
      next.length > 0 &&
      shouldOverlayLivePulse({
        range,
        liveAt,
        lastAt: last?.at ?? null,
        tradingDateKey,
      })
    ) {
      const liveDate = tradingDateKey(liveAt);
      const lastDate = last ? tradingDateKey(last.at) : null;
      const livePoint: PulseHistoryPoint = {
        at: liveAt,
        score: liveScore,
        provisional: false,
        coverage: 1,
        regime: liveScore >= 50 ? "Constructive" : "Defensive",
        positiveCount: 0,
        comparableCount: 0,
      };
      const sameBucket =
        last &&
        lastDate === liveDate &&
        (["3M", "6M", "1Y"].includes(range) ||
          Math.abs(Date.parse(liveAt) - Date.parse(last.at)) < 5 * 60_000);
      if (sameBucket && last) next[next.length - 1] = { ...last, ...livePoint };
      else if (!last || Date.parse(liveAt) > Date.parse(last.at))
        next.push(livePoint);
    }
    return next
      .filter(
        (point): point is PulseHistoryPoint & { score: number } =>
          point.score != null,
      )
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }, [liveAt, liveScore, points, range]);

  const active = hover != null ? series[hover] : series.at(-1);
  const width = 100;
  const height = 36;
  const domain = useMemo(
    () => pulseDomain(series.map((point) => point.score)),
    [series],
  );
  const midY = pointY(50, height, domain.min, domain.max);
  const fiftyVisible = 50 >= domain.min && 50 <= domain.max;
  const axisDay =
    range === "1D" && series[0] ? tradingDateKey(series[0].at) : null;
  const xs = useMemo(
    () =>
      series.map((point, index) =>
        range === "1D"
          ? sessionPointX(point.at, width, axisDay ?? undefined)
          : pointX(index, series.length, width),
      ),
    [axisDay, range, series],
  );
  const ys = useMemo(
    () =>
      series.map((point) =>
        pointY(point.score, height, domain.min, domain.max),
      ),
    [domain.max, domain.min, series],
  );
  const path = useMemo(() => pulseLinePath(xs, ys), [xs, ys]);
  const area = useMemo(() => pulseAreaPath(xs, ys, midY), [midY, xs, ys]);
  const midOffset = fiftyVisible
    ? `${(((domain.max - 50) / Math.max(domain.max - domain.min, 1)) * 100).toFixed(2)}%`
    : "50%";

  return (
    <div className="mb-2 flex min-h-0 flex-1 flex-col">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--ib-text-muted)]">
            Pulse history
            {failed ? (
              <span className="text-[var(--state-warning)]">
                {" "}
                · Refresh failed
              </span>
            ) : null}
          </p>
          <p className="mt-0.5 font-mono text-[10px] text-[var(--ib-text-secondary)]">
            {active?.score != null
              ? `${active.score} · ${range === "1D" ? formatMarketTime(active.at) : formatMarketDateTime(active.at, { date: true })}`
              : loading
                ? "Loading history…"
                : "No history for this period"}
          </p>
        </div>
        <div
          role="group"
          aria-label="Market Pulse and ETF time frame"
          className="inline-flex gap-0.5 rounded-md border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-1)] p-0.5 max-sm:w-full"
        >
          {PULSE_HISTORY_RANGES.map((item) => (
            <button
              type="button"
              key={item}
              aria-pressed={range === item}
              title={RANGE_COPY[item]}
              onClick={() => {
                setHover(null);
                setRange(item);
              }}
              className={cn(
                "min-h-7 flex-1 rounded px-2 font-mono text-[11px] font-medium sm:px-3",
                range === item
                  ? "bg-[var(--ib-surface-3)] text-[var(--ib-text-primary)] shadow-sm"
                  : "text-[var(--ib-text-muted)] hover:bg-[var(--ib-surface-hover)] hover:text-[var(--ib-text-primary)]",
              )}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      <div
        className="relative min-h-[148px] flex-1 overflow-hidden rounded-[5px] border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-2)] lg:min-h-[168px]"
        onMouseLeave={() => setHover(null)}
      >
        {series.length ? (
          <svg
            role="img"
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full"
            aria-label={`Market Pulse ${range} path, latest score ${active?.score ?? "unavailable"}`}
            onMouseMove={(event) => {
              const bounds = event.currentTarget.getBoundingClientRect();
              const ratio = (event.clientX - bounds.left) / bounds.width;
              if (range === "1D") {
                let best = 0;
                let bestDist = Number.POSITIVE_INFINITY;
                xs.forEach((x, index) => {
                  const dist = Math.abs(x / width - ratio);
                  if (dist < bestDist) {
                    bestDist = dist;
                    best = index;
                  }
                });
                setHover(best);
                return;
              }
              setHover(
                Math.min(
                  series.length - 1,
                  Math.max(
                    0,
                    Math.round(ratio * Math.max(series.length - 1, 1)),
                  ),
                ),
              );
            }}
          >
            <defs>
              <linearGradient
                id={`${gradientId}-stroke`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor={UP} />
                <stop offset={midOffset} stopColor={UP} />
                <stop offset={midOffset} stopColor={DOWN} />
                <stop offset="100%" stopColor={DOWN} />
              </linearGradient>
              <clipPath id={`${gradientId}-above`}>
                <rect x="0" y="0" width={width} height={Math.max(midY, 0)} />
              </clipPath>
              <clipPath id={`${gradientId}-below`}>
                <rect
                  x="0"
                  y={Math.min(Math.max(midY, 0), height)}
                  width={width}
                  height={Math.max(height - midY, 0)}
                />
              </clipPath>
            </defs>
            {area ? (
              <>
                <path
                  d={area}
                  fill={`color-mix(in oklab, ${UP} 18%, transparent)`}
                  clipPath={`url(#${gradientId}-above)`}
                />
                <path
                  d={area}
                  fill={`color-mix(in oklab, ${DOWN} 18%, transparent)`}
                  clipPath={`url(#${gradientId}-below)`}
                />
              </>
            ) : null}
            {path ? (
              <path
                d={path}
                fill="none"
                stroke={`url(#${gradientId}-stroke)`}
                strokeWidth="1.15"
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            {fiftyVisible ? (
              <line
                x1={xs[0] ?? 0}
                x2={xs.at(-1) ?? width}
                y1={midY}
                y2={midY}
                stroke="color-mix(in oklab, var(--ib-text-muted) 70%, transparent)"
                strokeWidth="0.4"
                strokeDasharray="1.4 1.1"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            <path
              d={`M${xs.at(-1)} ${ys.at(-1)}h0.001`}
              stroke={series.at(-1)!.score >= 50 ? UP : DOWN}
              strokeLinecap="round"
              strokeWidth="7"
              vectorEffect="non-scaling-stroke"
            />
            {active && hover != null && series.length > 1 ? (
              <line
                x1={xs[hover]}
                x2={xs[hover]}
                y1="0"
                y2={height}
                stroke="var(--ib-text-muted)"
                strokeWidth="0.35"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
          </svg>
        ) : (
          <div className="absolute inset-0 grid place-items-center px-4 text-center text-[10px] text-[var(--ib-text-muted)]">
            {loading
              ? "Loading pulse history…"
              : "Pulse history unavailable for this period."}
          </div>
        )}
        {series.length > 0 && (
          <div className="pointer-events-none absolute inset-y-2 left-2 font-mono text-[8px] text-[var(--ib-text-muted)]">
            <span className="absolute top-0">{Math.round(domain.max)}</span>
            {fiftyVisible ? (
              <span
                className="absolute -translate-y-1/2"
                style={{
                  top: `${((domain.max - 50) / Math.max(domain.max - domain.min, 1)) * 100}%`,
                }}
              >
                50
              </span>
            ) : null}
            <span className="absolute bottom-0">{Math.round(domain.min)}</span>
          </div>
        )}
      </div>
    </div>
  );
}
