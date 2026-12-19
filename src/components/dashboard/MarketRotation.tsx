"use client";

import { useEffect, useState } from "react";
import { ArrowRightLeft } from "lucide-react";
import { BasketTitle } from "./BasketTitle";
import { pollWhileVisible } from "@/lib/dashboard/visible-poll";
import type {
  RotationPeriod,
  RotationRow,
  RotationSnapshot,
  ThemeRotationRow,
} from "@/lib/market-data/rotation";
import type { HeatmapCell } from "@/lib/market-data/overview-analytics";
import type { DashboardCoverageDigest } from "@/lib/watchlists/dashboard-digest";
import {
  formatMarketDateTime,
  formatMarketTime,
  formatSignedNumber,
  formatSignedPercent,
  marketToneClass,
} from "@/lib/utils/format";
import { TICKER_META } from "@/lib/reports/universe";
import { cn } from "@/lib/utils/cn";

const periods: [RotationPeriod, string][] = [
  ["day", "Session"],
  ["opening", "First hour"],
  ["midday", "Midday"],
  ["closing", "Final hour"],
  ["week", "Week"],
  ["month", "Month"],
  ["3m", "3M"],
  ["6m", "6M"],
  ["ytd", "YTD"],
];
const muted = "text-[var(--ib-text-muted)]";
const label = "font-mono text-[10px] uppercase tracking-wider";
const sectorName = (ticker: string) => TICKER_META[ticker]?.name ?? ticker;
const points = (value: number) =>
  formatSignedNumber(Math.abs(value) < 0.005 ? 0 : value) + " pp";
const needsDailyHistory = (period: RotationPeriod) =>
  period === "3m" || period === "6m" || period === "ytd";

function rankings<T extends { spread: number }>(rows: T[], all: boolean) {
  const leaders = rows.filter((r) => r.spread >= 0.005);
  const laggards = rows.filter((r) => r.spread <= -0.005).reverse();
  const extremes = [...leaders.slice(0, 3), ...laggards.slice(0, 3).reverse()];
  const ranked = all || !extremes.length ? rows : extremes;
  return { leaders, laggards, ranked };
}

function leadershipChange(snapshot: RotationSnapshot, themes = false) {
  const { opening, midday, closing } = snapshot.windows;
  const later = closing.through ? closing : midday;
  const earlier = closing.through ? midday : opening;
  if (!later.through || earlier.through !== earlier.end) return null;
  const comparable = (window: typeof earlier) =>
    themes
      ? window.themes
      : window.rows.map((row) => ({
          ...row,
          id: row.ticker,
          name: sectorName(row.ticker),
        }));
  const earlierRows = comparable(earlier);
  const common = new Set(earlierRows.map((row) => row.id));
  const laterRows = comparable(later).filter((row) => common.has(row.id));
  if (laterRows.length < (themes ? Math.max(2, snapshot.themeCount / 2) : 6))
    return null;
  const current = laterRows[0];
  const from = closing.through ? "midday" : "the first hour";
  const to = closing.through ? "the final hour" : "midday";
  if (themes) {
    const prior = new Map(earlier.themes.map((row) => [row.id, row]));
    const turns = later.themes
      .flatMap((row) => {
        const before = prior.get(row.id);
        if (
          !before ||
          before.priced !== before.total ||
          row.priced !== row.total ||
          Math.abs(before.spread) < 0.005 ||
          Math.abs(row.spread) < 0.005 ||
          before.spread * row.spread >= 0
        )
          return [];
        return [{ row, before, swing: Math.abs(row.spread - before.spread) }];
      })
      .sort((a, b) => b.swing - a.swing);
    const turn = turns[0];
    if (turn)
      return (
        turn.row.name +
        " moved from " +
        points(turn.before.spread) +
        " vs SPY in " +
        from +
        " to " +
        points(turn.row.spread) +
        " in " +
        to +
        "."
      );
  }
  const previous = earlierRows.find((row) =>
    laterRows.some((other) => other.id === row.id),
  );
  if (!previous || current.spread < 0.005 || previous.spread < 0.005)
    return null;
  if (previous.id === current.id)
    return current.name + " led " + from + " and continues to lead " + to + ".";
  return (
    previous.name +
    " led " +
    from +
    ". " +
    current.name +
    " leads " +
    to +
    " (" +
    points(current.spread) +
    " vs SPY)."
  );
}

function RotationTable({
  rows,
  count,
  onSelectSymbol,
  onSelectSector,
  selectedSectorId,
  showBreadth = false,
  baskets,
}: {
  rows: (RotationRow | ThemeRotationRow)[];
  count: number;
  onSelectSymbol: (symbol: string) => void;
  onSelectSector?: (id: string) => void;
  selectedSectorId?: string;
  showBreadth?: boolean;
  baskets: DashboardCoverageDigest["deskSectors"];
}) {
  const [all, setAll] = useState(false);
  const { leaders, ranked } = rankings(rows, all);
  const scale = Math.max(0.01, ...rows.map((row) => Math.abs(row.spread)));
  const isTheme = Boolean(onSelectSector);
  const group = isTheme ? "themes" : "sectors";
  return (
    <>
      <p className={cn("text-right text-[11px]", muted)}>
        {leaders.length} of {rows.length} outperforming · {rows.length}/{count}{" "}
        covered
      </p>
      <table
        aria-label={
          isTheme ? "Theme baskets versus SPY" : "Sector ETFs versus SPY"
        }
        className="w-full table-fixed text-[11px] tabular-nums"
      >
        <thead
          className={cn("border-b border-[var(--ib-border-subtle)]", muted)}
        >
          <tr>
            <th className="pb-1 text-left font-normal">
              {isTheme ? "Theme" : "Sector ETF"}
            </th>
            {showBreadth && (
              <th className="w-[17%] text-right font-normal">Beat SPY</th>
            )}
            <th className="w-[22%] text-right font-normal">Return</th>
            <th className="w-[26%] text-right font-normal">vs SPY</th>
          </tr>
        </thead>
        <tbody>
          {ranked.map((row) => {
            const theme = "id" in row ? row : null;
            const ticker = "ticker" in row ? row.ticker : row.leader;
            const selected = theme ? theme.id === selectedSectorId : undefined;
            const basket = theme ? baskets.find(item => item.id === theme.id) :
              baskets.find(item => item.kind === "sector" && item.benchmarkSymbol === ticker);
            return (
              <tr
                key={theme?.id ?? ticker}
                className={cn(
                  "border-b border-[var(--ib-border-subtle)] hover:bg-[var(--ib-surface-2)]",
                  selected && "bg-[var(--ib-surface-selected)]",
                )}
              >
                <td>
                  <button
                    type="button"
                    className="py-1.5 pr-1 text-left hover:underline"
                    aria-pressed={selected}
                    data-chart-symbol={basket?.members?.length ? undefined : ticker || undefined}
                    title={
                      theme && !basket?.members?.length
                        ? "Leading member " +
                          ticker +
                          " · " +
                          theme.priced +
                          "/" +
                          theme.total +
                          " priced"
                        : undefined
                    }
                    onClick={() => {
                      if (theme) onSelectSector?.(theme.id);
                      if (ticker) onSelectSymbol(ticker);
                    }}
                  >
                    <BasketTitle name={theme?.name ?? sectorName(ticker)} members={basket?.members} />{" "}
                    <span data-chart-symbol={ticker || undefined} className={cn("font-mono text-[9px]", muted)}>
                      {ticker}
                    </span>
                    {theme && theme.priced < theme.total && (
                      <span className={cn("block text-[9px]", muted)}>
                        {theme.priced}/{theme.total} priced
                      </span>
                    )}
                  </button>
                </td>
                {showBreadth && theme && (
                  <td className="text-right font-mono">
                    {theme.beating}/{theme.priced}
                  </td>
                )}
                <td className="text-right font-mono">
                  {formatSignedPercent(row.change)}
                </td>
                <td
                  className={cn(
                    "text-right font-mono",
                    marketToneClass(row.spread),
                  )}
                >
                  {points(row.spread)}
                  <span
                    aria-hidden="true"
                    className="ml-auto block h-0.5 bg-current opacity-50"
                    style={{ width: (Math.abs(row.spread) / scale) * 85 + "%" }}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {(all || ranked.length < rows.length) && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="text-[11px] underline underline-offset-2"
        >
          {all
            ? "Show leaders and laggards"
            : "Show all " + rows.length + " " + group}
        </button>
      )}
    </>
  );
}

function windowLabel(
  period: RotationPeriod,
  view: RotationSnapshot["windows"][RotationPeriod],
) {
  if (period === "week" || period === "month") {
    return (
      (period === "week" ? "Week" : "Month") +
      " to date · From " +
      formatMarketDateTime(view.start)
    );
  }
  if (needsDailyHistory(period)) {
    const name =
      period === "ytd"
        ? "Year to date"
        : period === "3m"
          ? "3 months"
          : "6 months";
    return name + " · From " + formatMarketDateTime(view.start);
  }
  return formatMarketTime(view.start) + " – " + formatMarketTime(view.end);
}

function ThemeRotation({
  period,
  sectorSnapshot,
  live,
  themes,
  selectedSectorId,
  onSelectSector,
  onSelectSymbol,
}: {
  period: RotationPeriod;
  sectorSnapshot: RotationSnapshot | null;
  live: boolean;
  themes: DashboardCoverageDigest["deskSectors"];
  selectedSectorId?: string;
  onSelectSector: (id: string) => void;
  onSelectSymbol: (ticker: string) => void;
}) {
  const [snapshot, setSnapshot] = useState<RotationSnapshot | null>(null);
  const [failed, setFailed] = useState(false);
  const through = sectorSnapshot?.windows.day.through;
  const session = sectorSnapshot?.session;
  const membership = themes
    .filter((theme) => theme.kind === "theme")
    .map((theme) => theme.id + "/" + theme.symbolCount)
    .sort()
    .join(",");
  const extended = needsDailyHistory(period);
  // Request the member history once per completed benchmark bar, independently
  // of the smaller ETF request. Switching tabs uses the same windows.
  useEffect(() => {
    if (!live || !through) return;
    let complete = false;
    return pollWhileVisible(async (signal) => {
      if (complete) return;
      try {
        const response = await fetch(
          "/api/dashboard/rotation?scope=themes" +
            (extended ? "&extended=1" : ""),
          {
            signal: AbortSignal.any([signal, AbortSignal.timeout(22000)]),
          },
        );
        if (!response.ok) throw new Error("Theme data unavailable");
        const next: RotationSnapshot | null = await response.json();
        if (!next) throw new Error("No theme snapshot");
        if (signal.aborted) return;
        setSnapshot(next);
        setFailed(false);
        complete =
          next.windows.day.through === through &&
          (!next.themeCount ||
            (extended
              ? [next.windows["3m"], next.windows["6m"], next.windows.ytd].some(
                  (window) => window.themes.length > 0,
                )
              : next.windows.day.themes.length > 0));
      } catch {
        if (!signal.aborted) setFailed(true);
      }
    }, 60000);
  }, [live, through, extended, membership]);

  const current = live && snapshot?.session === session ? snapshot : null;
  const view = current?.windows[period];
  const target = sectorSnapshot?.windows[period];
  const daily = themes.filter((t) => t.kind === "theme");
  const fallback = (!live || failed) && !view && period === "day";
  const rows: ThemeRotationRow[] =
    view?.themes ??
    (fallback
      ? daily
          .flatMap((t) => {
            const priced = t.returnCount ?? t.quotedCount;
            if (
              t.returnBasis === "benchmark" ||
              t.avg1dPercent == null ||
              t.vsSpy1dPercent == null ||
              priced < 2 ||
              priced * 2 < t.symbolCount
            )
              return [];
            return [
              {
                id: t.id,
                name: t.name,
                change: t.avg1dPercent,
                spread: t.vsSpy1dPercent,
                priced,
                total: t.symbolCount,
                beating: 0,
                leader: t.leaders[0] ?? "",
              },
            ];
          })
          .sort((a, b) => b.spread - a.spread)
      : []);
  const { leaders, laggards } = rankings(rows, false);
  const count = current?.themeCount ?? daily.length;
  const shift =
    current && period === "day" ? leadershipChange(current, true) : null;
  const empty =
    target && sectorSnapshot && target.start > sectorSnapshot.observedAt
      ? "Window opens at " + formatMarketTime(target.start)
      : failed
        ? "Theme prices unavailable. Retrying…"
        : live && (!current || (extended && !current.extended))
          ? extended
            ? "Loading historical basket prices…"
            : "Waiting for matched five-minute prices…"
          : !count
            ? "No active theme baskets."
            : "Too few members have prices for this window.";
  if (!live && !count) return null;
  return (
    <section
      aria-label="Theme rotation"
      className="space-y-2 border-t border-[var(--ib-border-control)] pt-3"
    >
      <h3 className={cn(label, muted)}>Theme baskets</h3>
      {rows.length ? (
        <>
          <p
            className="text-[13px] font-semibold leading-snug"
            aria-live="polite"
          >
            {[
              leaders[0] && leaders[0].name + " leads",
              laggards[0] && laggards[0].name + " trails",
            ]
              .filter(Boolean)
              .join(" · ") || "Themes tracking SPY"}
          </p>
          {shift && (
            <p className="text-[11px] leading-4 text-[var(--ib-text-secondary)]">
              {shift}
            </p>
          )}
          <p className={cn("text-[10px]", muted)}>
            {view ? windowLabel(period, view) : "Since previous close"}
            {view?.through &&
              " · Through " + formatMarketDateTime(view.through)}
            {view &&
              (extended ? " · Yahoo daily open / 5m close" : " · Yahoo 5m")}
            {failed && " · Refresh unavailable"}
          </p>
          <RotationTable
            baskets={themes}
            rows={rows}
            count={count}
            onSelectSymbol={onSelectSymbol}
            onSelectSector={onSelectSector}
            selectedSectorId={selectedSectorId}
            showBreadth={!fallback}
          />
          <p className={cn("text-[10px] leading-4", muted)}>
            Equal-weight returns require prices for at least half the basket and
            two members.{" "}
            {!fallback &&
              "Tickers show the leading member. Beat SPY counts outperformers among priced members."}
          </p>
        </>
      ) : (
        <p role="status" className={cn("text-[11px]", muted)}>
          {empty}
        </p>
      )}
    </section>
  );
}

export function MarketRotation({
  cells,
  themes,
  spyDay,
  asOf,
  live,
  demo,
  onSelectSymbol,
  onSelectSector,
  selectedSectorId,
}: {
  cells: HeatmapCell[];
  themes: DashboardCoverageDigest["deskSectors"];
  spyDay: number | null;
  asOf: string;
  live: boolean;
  demo: boolean;
  onSelectSymbol: (ticker: string) => void;
  onSelectSector: (id: string) => void;
  selectedSectorId?: string;
}) {
  const [period, setPeriod] = useState<RotationPeriod>("day");
  const [snapshot, setSnapshot] = useState<RotationSnapshot | null>(null);
  const [failed, setFailed] = useState(false);
  const extended = needsDailyHistory(period);
  useEffect(() => {
    if (!live) return;
    return pollWhileVisible(async (signal) => {
      try {
        const response = await fetch(
          "/api/dashboard/rotation" + (extended ? "?extended=1" : ""),
          {
            signal: AbortSignal.any([
              signal,
              AbortSignal.timeout(extended ? 22000 : 12000),
            ]),
          },
        );
        if (!response.ok) throw new Error("Rotation unavailable");
        const next: RotationSnapshot | null = await response.json();
        if (!signal.aborted) {
          setSnapshot(next);
          setFailed(!next);
        }
      } catch {
        if (!signal.aborted) setFailed(true);
      }
    }, 60000);
  }, [live, extended]);
  const view = live ? snapshot?.windows[period] : null;
  const fallback = !view && period === "day";
  const rows =
    view?.rows ??
    (fallback
      ? cells
          .flatMap((cell) =>
            cell.key !== "SMH" && cell.changePercent != null && spyDay != null
              ? [
                  {
                    ticker: cell.key,
                    change: cell.changePercent,
                    spread: cell.changePercent - spyDay,
                  },
                ]
              : [],
          )
          .sort((a, b) => b.spread - a.spread)
      : []);
  const { leaders, laggards } = rankings(rows, false);
  const spy = view?.spy ?? (fallback ? spyDay : null);
  const through = view?.through ?? (fallback ? asOf : null);
  const start = view ? formatMarketTime(view.start) : "";
  const range = view ? windowLabel(period, view) : "Since previous close";
  const pending = view && snapshot && view.start > snapshot.observedAt;
  const shift =
    live && snapshot && period === "day" ? leadershipChange(snapshot) : null;
  return (
    <section
      aria-label="Market rotation"
      className="min-w-0 rounded-[6px] border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-1)]"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ib-border-subtle)] px-3 py-2.5">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <ArrowRightLeft aria-hidden="true" size={15} />
          Market rotation
        </h2>
        <span className="flex items-baseline gap-1.5 font-mono tabular-nums">
          <span data-chart-symbol="SPY" className={cn(label, muted)}>
            SPY
          </span>
          <b
            aria-label="SPY return"
            className={cn("text-xs", marketToneClass(spy))}
          >
            {formatSignedPercent(spy)}
          </b>
        </span>
      </header>
      <div className="space-y-3 p-3">
        <div
          className="grid grid-cols-[repeat(20,minmax(0,1fr))] gap-1 sm:flex xl:grid min-[1600px]:flex"
          role="group"
          aria-label="Rotation timeframe"
        >
          {periods.map(([key, name]) => (
            <button
              key={key}
              type="button"
              aria-pressed={period === key}
              disabled={!live && key !== "day"}
              onClick={() => setPeriod(key)}
              className={cn(
                "col-span-4 min-h-8 whitespace-nowrap rounded px-1 py-1 text-[11px] enabled:hover:bg-[var(--ib-surface-hover)] disabled:opacity-50 sm:px-2",
                ["day", "opening", "midday", "closing"].includes(key) && "col-span-5",
                period === key
                  ? "bg-[var(--ib-surface-selected)] font-semibold ring-1 ring-[var(--ib-border-control)]"
                  : muted,
              )}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="space-y-1" aria-live="polite">
          <h3 className={cn(label, muted)}>Sector ETFs</h3>
          <p className="text-[13px] font-semibold leading-snug">
            {rows.length >= 2
              ? [
                  leaders[0] && sectorName(leaders[0].ticker) + " leads",
                  laggards[0] && sectorName(laggards[0].ticker) + " trails",
                ]
                  .filter(Boolean)
                  .join(" · ") || "Sectors tracking SPY"
              : pending
                ? "Window opens at " + start
                : rows.length
                  ? "Limited sector coverage"
                  : extended && !snapshot?.extended && !failed
                    ? "Loading historical sector prices…"
                    : "Awaiting matched sector prices"}
          </p>
          {shift && (
            <p className="text-[11px] leading-4 text-[var(--ib-text-secondary)]">
              {shift}
            </p>
          )}
          <p className={cn("text-[10px]", muted)}>
            {view || fallback ? range : "Five-minute sector ETF bars"}
            {through && " · Through " + formatMarketDateTime(through)}
            {view &&
              (extended ? " · Yahoo daily open / 5m close" : " · Yahoo 5m")}
            {view?.through &&
              snapshot &&
              Math.min(Date.parse(view.end), Date.parse(snapshot.observedAt)) -
                Date.parse(view.through) >=
                900_000 &&
              " · Delayed bars"}
            {demo && " · Demo"}
            {failed && " · Refresh unavailable"}
          </p>
        </div>
        {rows.length > 0 && (
          <RotationTable
            baskets={themes}
            rows={rows}
            count={11}
            onSelectSymbol={onSelectSymbol}
          />
        )}
        <ThemeRotation
          period={period}
          sectorSnapshot={live ? snapshot : null}
          live={live}
          themes={themes}
          selectedSectorId={selectedSectorId}
          onSelectSector={onSelectSector}
          onSelectSymbol={onSelectSymbol}
        />
        <p className={cn("text-[10px] leading-4", muted)}>
          Spreads are percentage points above or below SPY. Relative prices
          indicate leadership. Dollar flows require separate fund-flow data.
        </p>
      </div>
    </section>
  );
}
