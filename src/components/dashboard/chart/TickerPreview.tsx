"use client";

import { pollWhileVisible } from "@/lib/dashboard/visible-poll";
import { Expand, LoaderCircle } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { NormalizedBar } from "@/lib/providers/types";
import Link from "next/link";
import { percentChange } from "@/lib/domain/market-math";
import {
  formatCompactCurrency,
  formatMarketDateTime,
  formatPrice,
  formatRelativeVolume,
  formatSignedPercent,
  formatVolume,
  marketToneClass,
} from "@/lib/utils/format";
import { rangeStartIso } from "./chart-model";
import { previewSeries, type PreviewSeries } from "./preview-series";
import type {
  PulseBenchmark,
  PulseHistoryRange,
} from "@/lib/market-data/pulse-history";
import type { PreviewQuote } from "./preview-quote";

type History = { series: PreviewSeries; status: string };
export type PreviewCache = Map<string, { history: History; expires: number }>;

async function loadPreview(
  symbol: string,
  mock: boolean,
  signal: AbortSignal,
): Promise<History | string> {
  const query = new URLSearchParams({
    symbol,
    interval: "5m",
    limit: "288",
    start: rangeStartIso("1D"),
    surface: "derived_charts",
  });
  const response = await fetch(`/api/market/bars?${query}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  if (!response.ok) {
    return response.status === 429
      ? "Rate limited. Try again shortly."
      : "Price history unavailable.";
  }
  const data: {
    bars?: NormalizedBar[];
    source?: string;
    latencyClass?: string;
    stale?: boolean;
  } = await response.json();
  const series = previewSeries(symbol, data.bars ?? []);
  if (!series) return "No five-minute session data available.";
  const status =
    mock || data.source === "fixtures"
      ? "Mock"
      : data.stale || data.latencyClass === "stale"
        ? "Stale"
        : data.latencyClass !== "realtime"
          ? "Delayed"
          : data.bars?.some((bar) => bar.providerName === "yahoo")
            ? "Mixed feed"
            : "Real-time";
  return { series, status };
}

const dayLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago",
  month: "short",
  day: "numeric",
  year: "numeric",
});

function SessionLine({
  period,
  baseline,
  series,
  symbol,
  active,
  onActive,
}: {
  period?: PulseHistoryRange;
  baseline?: number | null;
  series: PreviewSeries;
  symbol: string;
  active: number | null;
  onActive: (index: number | null) => void;
}) {
  const fill = useId();
  const { points, regularOpen } = series;
  const first = points[0]!;
  const last = points.at(-1)!;
  const prices = points.map((point) => point.price);
  const reference = baseline ?? first.price;
  const low = Math.min(reference, ...prices);
  const high = Math.max(reference, ...prices);
  const indices = new Map(points.map((point, index) => [point.time, index]));
  const x = (time: number) =>
    first.time === last.time
      ? 160
      : period
        ? 4 + (312 * (indices.get(time) ?? 0)) / (points.length - 1)
        : 4 + (312 * (time - first.time)) / (last.time - first.time);
  const y = (price: number) =>
    high === low ? 53 : 96 - (86 * (price - low)) / (high - low);
  const line = points
    .map(({ time, price }) => `${x(time).toFixed(1)},${y(price).toFixed(1)}`)
    .join(" ");
  const current = active == null ? last : (points[active] ?? last);
  const hasPre = first.time < regularOpen;
  const hasRegular = !period && last.time >= regularOpen;
  const split = hasRegular ? x(regularOpen) : 320;
  return (
    <>
      <svg
        role="img"
        aria-label={`${symbol} ${period ?? "5-minute"} prices, ${formatPrice(first.price, symbol)} to ${formatPrice(last.price, symbol)}`}
        viewBox="0 0 320 106"
        className={`w-full cursor-crosshair ${marketToneClass(last.price - reference)}`}
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const pos = ((event.clientX - rect.left) / rect.width) * 320;
          let closest = 0;
          points.forEach(({ time }, i) => {
            if (
              Math.abs(x(time) - pos) < Math.abs(x(points[closest]!.time) - pos)
            )
              closest = i;
          });
          onActive(closest);
        }}
        onPointerLeave={() => onActive(null)}
      >
        <defs>
          <linearGradient id={fill} x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="currentColor" stopOpacity=".2" />
            <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
          </linearGradient>
        </defs>
        {hasPre && (
          <rect
            width={split}
            height="106"
            fill="var(--ib-text-muted)"
            opacity=".09"
          />
        )}
        {hasPre && hasRegular && (
          <path
            d={`M${split},0V106`}
            stroke="var(--ib-text-muted)"
            strokeDasharray="3 3"
          />
        )}
        <path
          d={`M0,${y(reference)}H320`}
          stroke="var(--ib-text-muted)"
          strokeDasharray="2 4"
          opacity=".55"
        />
        {points.length > 1 && (
          <polygon points={`4,106 ${line} 316,106`} fill={`url(#${fill})`} />
        )}
        <polyline
          points={line}
          fill="none"
          stroke="currentColor"
          vectorEffect="non-scaling-stroke"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        {active != null && (
          <path d={`M${x(current.time)},0V106`} stroke="var(--ib-text-muted)" />
        )}
        <circle
          cx={x(current.time)}
          cy={y(current.price)}
          r="3"
          fill="currentColor"
        />
      </svg>
      <div className="mt-1 flex items-center justify-between text-[10px] text-[var(--ib-text-muted)]">
        {hasPre && (
          <span className="flex items-center gap-1">
            <span className="size-2 rounded-sm bg-[var(--ib-text-muted)] opacity-40" />
            Pre-market
          </span>
        )}
        {hasPre && hasRegular && <span>8:30 a.m. CT open</span>}
        {hasRegular && <span>Regular session</span>}
        {period && (
          <>
            <span>{dayLabel.format(first.time)}</span>
            <span>{dayLabel.format(last.time)}</span>
          </>
        )}
      </div>
    </>
  );
}

export function TickerPreview({
  period,
  symbol,
  anchor,
  mode,
  quote,
  cache,
  onExpand,
}: {
  symbol: string;
  period?: {
    range: PulseHistoryRange;
    data?: PulseBenchmark;
    loading: boolean;
    failed: boolean;
    mock: boolean;
  };
  anchor?: HTMLElement;
  mode: "mock" | "provider" | "unavailable";
  quote?: PreviewQuote;
  cache: PreviewCache;
  onExpand: React.MouseEventHandler<HTMLButtonElement>;
}) {
  const pinned = !anchor;
  const panel = useRef<HTMLDivElement>(null);
  const key = `${mode}:${symbol}`;
  const [session, setHistory] = useState<History | null>(() => {
    const hit = cache.get(key);
    return hit && hit.expires > Date.now() ? hit.history : null;
  });
  const [issue, setMessage] = useState(
    mode === "unavailable" ? "Price history unavailable." : "",
  );
  const [active, setActive] = useState<number | null>(null);
  const multi = Boolean(period);
  const daily =
    period &&
    (period.range === "3M" || period.range === "6M" || period.range === "1Y");
  const interval = daily
    ? "Daily"
    : period?.range === "WTD"
      ? "15m"
      : period
        ? "1h"
        : "5m";
  const prices = period?.data?.points.map((p) => p.price) ?? [];
  const history: History | null = !period
    ? session
    : period.data && prices.length
      ? {
          status: period.mock ? "Mock" : "Regular session",
          series: {
            points: period.data.points,
            regularOpen: 0,
            openingPrice: null,
            volume: null,
            high: Math.max(...prices),
            low: Math.min(...prices),
          },
        }
      : null;
  const message = !period
    ? issue
    : period.failed
      ? "History unavailable."
      : !history && !period.loading
        ? "No prices available for this period."
        : "";

  useEffect(() => {
    if (multi || mode === "unavailable") return;
    async function refresh(signal: AbortSignal) {
      try {
        const hit = cache.get(key);
        if (hit && hit.expires > Date.now()) {
          setHistory(hit.history);
          setMessage("");
          return;
        }
        const result = await loadPreview(symbol, mode === "mock", signal);
        if (signal.aborted) return;
        if (typeof result === "string") {
          setMessage(result);
          return;
        }
        if (!cache.has(key) && cache.size >= 40)
          cache.delete(cache.keys().next().value!);
        cache.set(key, {
          history: result,
          expires: Date.now() + (pinned ? 60_000 : 30_000),
        });
        setHistory(result);
        setMessage("");
        setActive(null);
      } catch {
        if (!signal.aborted) setMessage("Price history unavailable.");
      }
    }
    if (pinned) return pollWhileVisible(refresh, 60_000);
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [symbol, cache, pinned, key, mode, multi]);

  useLayoutEffect(() => {
    if (!anchor) return;
    const target = anchor;
    const node = panel.current!;
    function position() {
      const { width, height } = node.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      const left = Math.max(
        10,
        Math.min(rect.left, window.innerWidth - width - 10),
      );
      const below = rect.bottom + 6;
      const above = rect.top - height - 6;
      const top = below + height <= window.innerHeight - 10 ? below : above;
      node.style.left = `${left}px`;
      node.style.top = `${Math.max(10, top)}px`;
    }
    position();
    window.addEventListener("scroll", position, true);
    return () => window.removeEventListener("scroll", position, true);
  }, [anchor, session, message, quote]);

  const points = history?.series.points;
  const point =
    active == null ? points?.at(-1) : (points?.[active] ?? points?.at(-1));
  const series = history?.series;
  const last = multi
    ? points?.at(-1)?.price
    : (quote?.last ?? points?.at(-1)?.price);
  const changePercent = period
    ? percentChange(last, period.data?.baseline)
    : quote?.changePercent;
  const baseline = period
    ? period.data?.baseline
    : pinned && last != null && changePercent != null && changePercent > -100
      ? last / (1 + changePercent / 100)
      : undefined;
  const change = percentChange(point?.price, baseline ?? points?.[0]?.price);
  const fromOpen =
    quote?.fromOpen ??
    percentChange(points?.at(-1)?.price, series?.openingPrice);
  const range =
    quote?.low != null && quote?.high != null
      ? { label: "Day range", low: quote.low, high: quote.high }
      : series && { label: "Chart range", low: series.low, high: series.high };
  const volume = quote?.volume ?? series?.volume;
  const metrics = [
    fromOpen != null && {
      label: quote?.fromOpen != null ? "From open" : "Chart from open",
      value: formatSignedPercent(fromOpen),
      tone: marketToneClass(fromOpen),
    },
    range && {
      label: range.label,
      value: `${formatPrice(range.low, symbol)} – ${formatPrice(range.high, symbol)}`,
      tone: "",
    },
    volume != null && {
      label: quote?.volume != null ? "Volume" : "Chart volume",
      value: formatVolume(volume),
      tone: "",
    },
    !pinned &&
      quote?.relativeVolume != null && {
        label: "Rel. volume",
        value: formatRelativeVolume(quote.relativeVolume),
        tone: "",
      },
    !pinned &&
      quote?.marketCap != null && {
        label: "Market cap",
        value: formatCompactCurrency(quote.marketCap),
        tone: "",
      },
    !pinned &&
      quote?.week != null && {
        label: "1 week",
        value: formatSignedPercent(quote.week),
        tone: marketToneClass(quote.week),
      },
  ].filter((metric) => Boolean(metric));
  return (
    <div
      ref={panel}
      role="region"
      aria-label={
        pinned
          ? `${symbol} ${period?.range ?? "intraday"} chart`
          : `${symbol} chart preview`
      }
      className={
        pinned
          ? "min-w-0 rounded-[6px] border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-inset)] p-3 sm:p-3.5"
          : "fixed z-[80] max-h-[calc(100dvh-20px)] w-[min(368px,calc(100vw-20px))] overflow-y-auto rounded-lg border border-[var(--ib-border-control)] bg-[var(--ib-surface-1)] p-3 text-[var(--ib-text-primary)] shadow-[var(--shadow-float)]"
      }
    >
      <div className="flex items-center justify-between gap-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 font-mono tabular-nums">
          <strong className="text-[15px]">{symbol}</strong>
          {last != null && (
            <span className="text-sm">{formatPrice(last, symbol)}</span>
          )}
          {changePercent != null && (
            <span
              className={`text-xs ${marketToneClass(changePercent)}`}
              title={
                multi ? "Change since the prior period close" : "Daily change"
              }
            >
              {formatSignedPercent(changePercent)}{" "}
              <span className="text-[10px]">{period?.range ?? "1D"}</span>
            </span>
          )}
          {!pinned && quote?.name && (
            <span className="w-full truncate font-sans text-[11px] text-[var(--ib-text-muted)]">
              {quote.name}
            </span>
          )}
        </div>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={pinned ? `Expand ${symbol} chart` : undefined}
          onClick={onExpand}
          title={pinned ? `Expand ${symbol} chart` : undefined}
          className={
            pinned
              ? "inline-flex size-7 shrink-0 items-center justify-center rounded text-[var(--ib-text-muted)] hover:bg-[var(--ib-surface-hover)] hover:text-[var(--ib-text-primary)]"
              : "inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded border border-[var(--ib-border-control)] px-2 text-xs font-medium hover:bg-[var(--ib-surface-hover)]"
          }
        >
          <Expand aria-hidden="true" className="size-3.5" />{" "}
          {!pinned && "Expand"}
        </button>
      </div>
      {history && point ? (
        <>
          <div className="mb-1 mt-2 flex flex-wrap justify-between gap-x-2 font-mono text-[10px] text-[var(--ib-text-muted)]">
            <span>
              {interval} ·{" "}
              {daily
                ? dayLabel.format(point.time)
                : formatMarketDateTime(new Date(point.time))}{" "}
              · {message ? "Stale · refresh failed" : history.status}
            </span>
            {(!pinned || active != null) && (
              <span
                className={marketToneClass(change)}
                title={
                  baseline != null
                    ? "Change from prior close"
                    : "Change from first plotted price"
                }
              >
                {active == null
                  ? null
                  : `${formatPrice(point.price, symbol)} · `}
                {formatSignedPercent(change)}
              </span>
            )}
          </div>
          <SessionLine
            period={period?.range}
            baseline={baseline}
            series={history.series}
            symbol={symbol}
            active={active}
            onActive={setActive}
          />
        </>
      ) : (
        <div
          role="status"
          className={`flex items-center justify-center gap-2 text-xs text-[var(--ib-text-muted)] ${message ? "min-h-14" : "min-h-[150px]"}`}
        >
          {!message && (
            <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
          )}
          {message || (multi ? "Loading history…" : "Loading 5-minute chart…")}
        </div>
      )}
      {!multi && metrics.length > 0 && (
        <dl
          className={`mt-2.5 grid ${pinned ? "grid-cols-[1fr_auto_1fr] [&>div:last-child]:text-right" : "grid-cols-[repeat(auto-fit,minmax(96px,1fr))]"} gap-x-2 gap-y-1.5 border-t border-[var(--ib-border-subtle)] pt-2`}
        >
          {metrics.map(
            (metric) =>
              metric && (
                <div key={metric.label}>
                  <dt className="text-[10px] text-[var(--ib-text-muted)]">
                    {metric.label}
                  </dt>
                  <dd
                    className={`font-mono text-[11px] font-medium tabular-nums ${metric.tone}`}
                  >
                    {metric.value}
                  </dd>
                </div>
              ),
          )}
        </dl>
      )}
      {!pinned && (
        <div className="mt-2 flex gap-3 border-t border-[var(--ib-border-subtle)] pt-1.5 text-[11px] text-[var(--ib-text-secondary)]">
          <Link
            prefetch={false}
            href={`/news?q=${encodeURIComponent(`why is ${symbol} moving today`)}`}
            className="hover:underline"
          >
            Why moving
          </Link>
          <Link
            prefetch={false}
            href={`/watchlists?ticker=${encodeURIComponent(symbol)}`}
            className="hover:underline"
          >
            Coverage
          </Link>
        </div>
      )}
    </div>
  );
}
