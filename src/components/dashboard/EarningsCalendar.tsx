"use client";

import { reactionWindow } from "@/lib/market-data/earnings/reaction-window";
import { useEarningsReactions } from "./useEarningsReactions";
import { EarningsReactionValue } from "./EarningsReactionValue";
import { calendarWithReports, historyWithReports } from "@/lib/market-data/earnings/reports";
import { useEarningsReports } from "./useEarningsReports";
import { useDashboardEarnings } from "./DashboardEarningsProvider";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { fromZonedTime } from "date-fns-tz";
import {
  AlertTriangle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Moon,
  Search,
  Sun,
  X,
} from "lucide-react";
import { EarningsResearch } from "./EarningsResearch";
import { EarningsHistoryPanel } from "@/components/dashboard/EarningsHistoryChart";
import { Badge } from "@/components/ui/Badge";
import { ChipToggle } from "@/components/ui/ChipToggle";
import { Panel } from "@/components/ui/Panel";
import { StatusIndicator } from "@/components/ui/StatusIndicator";
import {
  AVG_VOLUME_FILTER_OPTIONS,
  applyEarningsDisplayFilters,
  findEarningsSearchMatches,
  MARKET_CAP_FILTER_OPTIONS,
  pickBestEarningsSearchMatch,
  type AvgVolumeFilter,
  type MarketCapFilter,
} from "@/lib/market-data/earnings/display-filter";
import { rankOverviewEarningsRisk } from "@/lib/market-data/earnings/overview-risk";
import type { EarningsHistorySnapshot } from "@/lib/market-data/earnings/history-types";
import {
  type EarningsCalendarEvent,
  type EarningsCalendarSnapshot,
  type EarningsSession,
  type EarningsSourceHealth,
} from "@/lib/market-data/earnings/types";
import { looksLikeListedTicker, toCanonicalSymbol } from "@/lib/market-data/earnings/symbols";
import { addCalendarDays, foldWeekendReportDate, mondayOfChicagoWeek, parseIsoDateOnly } from "@/lib/market-data/earnings/window";
import {
  CHICAGO_TZ,
  chicagoDateString,
  earningsDefaultWeekStart,
} from "@/lib/scheduling/chicago-schedule";
import { cn } from "@/lib/utils/cn";
import {
  formatCompactCurrency,
  formatMarketDateTime,
  formatPrice,
  formatVolume,
} from "@/lib/utils/format";

type SessionFilter = "all" | "bmo" | "amc";

const FILTER_SELECT_CLASS =
  "h-7 max-sm:min-h-11 max-w-[9.5rem] rounded-[3px] border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-inset)] px-1.5 font-mono text-[10px] text-[var(--ib-text-primary)] outline-none focus:border-[var(--ib-border-control)]";

const SESSION_LABEL: Record<EarningsSession, string> = {
  bmo: "BMO",
  amc: "AMC",
  during: "RTH",
  unknown: "TBD",
};

function addChicagoDays(yyyyMmDd: string, days: number): string {
  return addCalendarDays(yyyyMmDd, days);
}

function formatChipDay(iso: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: CHICAGO_TZ,
    weekday: "short",
    day: "numeric",
  }).format(fromZonedTime(`${iso}T12:00:00`, CHICAGO_TZ));
}

function formatLongDay(iso: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: CHICAGO_TZ,
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(fromZonedTime(`${iso}T12:00:00`, CHICAGO_TZ));
}

function formatEps(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return "—";
  return (value < 0 ? "-$" : "$") + Math.abs(value).toFixed(2);
}

function impliedTone(percent: number | null | undefined) {
  if (percent == null) return "neutral" as const;
  if (percent >= 8) return "warn" as const;
  if (percent >= 4) return "info" as const;
  return "neutral" as const;
}

function sourceKind(source: EarningsSourceHealth) {
  if (!source.configured) return "disabled" as const;
  if (source.stale) return "stale" as const;
  if (source.ok) return "healthy" as const;
  return "failed" as const;
}

function SourceHealth({ data }: { data: EarningsCalendarSnapshot }) {
  const calendarAsOf =
    [data.meta.sources.finnhub.fetchedAt, data.meta.sources.alphaVantage.fetchedAt]
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1) ?? data.asOf;
  const tooltip = [
    `Finnhub: ${data.meta.sources.finnhub.configured ? (data.meta.sources.finnhub.ok ? "ok" : "error") : "not configured"} · ${data.meta.sources.finnhub.eventCount} events`,
    `Alpha Vantage: ${data.meta.sources.alphaVantage.configured ? (data.meta.sources.alphaVantage.ok ? "ok" : "error") : "not configured"} · ${data.meta.sources.alphaVantage.eventCount} events`,
    `Last calendar refresh: ${formatMarketDateTime(calendarAsOf, { seconds: true })}`,
    data.stale || data.meta.sources.finnhub.stale || data.meta.sources.alphaVantage.stale
      ? "Serving last successful calendar snapshot (stale)."
      : "Calendar snapshot is fresh.",
    `${data.events.length} events in ${data.meta.requestedWindow.from} → ${data.meta.requestedWindow.to}`,
  ].join("\n");

  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      title={tooltip}
      aria-label="Earnings source health"
    >
      <StatusIndicator
        kind={sourceKind(data.meta.sources.finnhub)}
        label={`FH ${data.meta.sources.finnhub.eventCount}`}
      />
      <StatusIndicator
        kind={sourceKind(data.meta.sources.alphaVantage)}
        label={`AV ${data.meta.sources.alphaVantage.eventCount}`}
      />
      {data.stale || data.meta.sources.finnhub.stale || data.meta.sources.alphaVantage.stale ? (
        <StatusIndicator kind="stale" label="Stale" />
      ) : null}
    </div>
  );
}

function EventRow({
  event,
  selected,
  onOpen,
  onSelectSymbol,
}: {
  event: EarningsCalendarEvent;
  selected: boolean;
  onOpen: () => void;
  onSelectSymbol?: (ticker: string) => void;
}) {
  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={selected}
        onClick={onOpen}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onOpen();
          }
        }}
        className={cn(
          "flex w-full cursor-pointer items-start gap-3 px-3 py-2.5 text-left transition-colors hover:bg-[var(--ib-surface-hover)]",
          selected && "bg-[var(--ib-surface-hover)]",
        )}
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <button
              type="button"
              className="font-mono text-[12px] font-semibold text-[var(--ib-maroon-300)] hover:underline"
              data-chart-symbol={event.ticker}
              onClick={(click) => {
                click.stopPropagation();
                onSelectSymbol?.(event.ticker);
              }}
            >
              {event.ticker}
            </button>
            {event.conflicted ? (
              <span
                className="inline-flex text-[var(--state-warning)]"
                title={`Providers disagree on the report date. Showing ${event.reportDate}${event.alternativeReportDate ? `; also ${event.alternativeReportDate}` : ""}.`}
              >
                <AlertTriangle className="size-3" aria-hidden="true" />
                <span className="sr-only">Provider dates conflict</span>
              </span>
            ) : null}
            <span className="truncate text-[12px] text-[var(--ib-text-primary)]">
              {event.companyName ?? "—"}
            </span>
          </span>
          <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10px] text-[var(--ib-text-muted)]">
            {event.epsActual != null && <span className="text-[var(--ib-text-primary)]">EPS actual {formatEps(event.epsActual)}</span>}
            <span>EPS est. {formatEps(event.epsEstimate)}</span>
            {event.revenueActual != null && <span>Rev actual {formatCompactCurrency(event.revenueActual)}</span>}
            {event.revenueEstimate != null && <span>Rev est. {formatCompactCurrency(event.revenueEstimate)}</span>}
          </span>
        </span>
        {event.reaction && <span className="text-[12px]"><EarningsReactionValue reaction={event.reaction} /></span>}
        {!event.reaction && event.impliedMove && <Badge tone={impliedTone(event.impliedMove.percent)}
          title={"ATM straddle through " + event.impliedMove.expiry}>
          {"\u00b1"}{event.impliedMove.percent.toFixed(1)}%
        </Badge>}
      </div>
    </li>
  );
}

function SessionColumn({
  title,
  icon,
  events,
  selectedId,
  onSelect,
  onSelectSymbol,
}: {
  title: string;
  icon: ReactNode;
  events: EarningsCalendarEvent[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onSelectSymbol?: (ticker: string) => void;
}) {
  return (
    <section className="min-w-0 rounded-[4px] border border-[var(--ib-border-subtle)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--ib-border-subtle)] bg-[var(--ib-surface-inset)] px-3 py-2">
        <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--ib-text-primary)]">
          {icon}
          {title}
        </div>
        <span className="font-mono text-[10px] tabular-nums text-[var(--ib-text-muted)]">
          {events.length}
        </span>
      </div>
      {events.length ? (
        <ul className="max-h-[420px] divide-y divide-[var(--ib-border-subtle)] overflow-y-auto">
          {events.map((event) => (
            <EventRow
              key={event.id}
              event={event}
              selected={event.id === selectedId}
              onOpen={() => onSelect(event.id)}
              onSelectSymbol={onSelectSymbol}
            />
          ))}
        </ul>
      ) : (
        <p className="px-3 py-8 text-center text-[12px] text-[var(--ib-text-muted)]">
          None scheduled.
        </p>
      )}
    </section>
  );
}

export function EarningsCalendar({
  onSelectSymbol,
  coverageTickers,
  inBookTickers,
}: {
  onSelectSymbol?: (ticker: string) => void;
  coverageTickers?: readonly string[];
  inBookTickers?: readonly string[];
}) {
  const { data, loading, fetchError, today, monday, calendar } = useDashboardEarnings();
  const [weekStart, setWeekStart] = useState(() =>
    earningsDefaultWeekStart(new Date()),
  );
  const [selectedDay, setSelectedDay] = useState(() => chicagoDateString(new Date()));
  const [sessionFilter, setSessionFilter] = useState<SessionFilter>("all");
  const [query, setQuery] = useState("");
  const [marketCapFilter, setMarketCapFilter] = useState<MarketCapFilter>("10b");
  const [avgVolumeFilter, setAvgVolumeFilter] = useState<AvgVolumeFilter>("any");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [history, setHistory] = useState<EarningsHistorySnapshot | null>(null);
  const [expanded, setExpanded] = useState(true);
  const [clickedTicker,setClickedTicker]=useState("");


  const weekDays = useMemo(
    () => Array.from({ length: 5 }, (_, index) => addChicagoDays(weekStart, index)),
    [weekStart],
  );
  const searchNeedle = query.trim();
  const {week,weekLoading,partial,lookup: lookupResult,searching,searchFailed,
    listings,listingsLoading,listingsFailed} = useEarningsReports(
    weekStart, expanded ? clickedTicker || searchNeedle : "", weekStart === monday ? calendar : undefined,
  );
  const listed = useMemo(() => new Set(listings ?? []), [listings]);
  const lookup = lookupResult && listed.has(lookupResult.ticker) ? lookupResult : null;
  const events = useMemo(() => {
    const isListed = ({ ticker }: { ticker: string }) =>
      listed.has(toCanonicalSymbol(ticker) ?? "");
    return calendarWithReports(
      (data?.events ?? []).filter(isListed),
      [...(week?.reports ?? []), ...(lookup?.reports ?? [])].filter(isListed),
      today,
    );
  }, [data?.events, week, lookup, today, listed]);
  const research = searchNeedle && !clickedTicker && lookup && (lookup.forecast || lookup.reports.length) ? lookup : null;
  const upcoming = research ? events.filter(event=>event.ticker===research.ticker && event.reportDate>=today &&
    event.epsActual==null && event.revenueActual==null)
    .sort((a,b)=>a.reportDate.localeCompare(b.reportDate))
    .find(event=>!research.forecast?.date || event.reportDate===research.forecast.date) ?? null : null;
  const riskRows = useMemo(
    () =>
      rankOverviewEarningsRisk({
        events,
        today,
        coverageTickers,
        inBookTickers,
        limit: 8,
      }),
    [coverageTickers, events, inBookTickers, today],
  );
  const activeDay = weekDays.includes(selectedDay)
    ? selectedDay
    : weekDays.includes(today)
      ? today
      : weekDays[0]!;

  const display = useMemo(
    () =>
      applyEarningsDisplayFilters(events, {
        weekStart: weekDays[0]!,
        weekEnd: addChicagoDays(weekDays[0]!, 6),
        session: sessionFilter,
        query,
        marketCap: marketCapFilter,
        avgVolume: avgVolumeFilter,
      }),
    [avgVolumeFilter, events, marketCapFilter, query, sessionFilter, weekDays],
  );
  const filtered = display.visible;
  const sizeFilterActive = marketCapFilter !== "any" || avgVolumeFilter !== "any";
  const searchScope = useMemo(
    () => ({
      session: sessionFilter,
      query,
      marketCap: marketCapFilter,
      avgVolume: avgVolumeFilter,
    }),
    [avgVolumeFilter, marketCapFilter, query, sessionFilter],
  );
  const searchMatches = useMemo(
    () =>
      searchNeedle
        ? findEarningsSearchMatches(events, searchScope)
        : [],
    [events, searchNeedle, searchScope],
  );
  const bestMatch = useMemo(
    () =>
      searchNeedle
        ? pickBestEarningsSearchMatch(events, searchScope, today)
        : null,
    [events, searchNeedle, searchScope, today],
  );
  // Jump once per search hit; subsequent manual navigation takes precedence.
  const matchKey = bestMatch && !research && !clickedTicker && !searching ? bestMatch.id + ":" + bestMatch.reportDate : null;
  const [previousMatch, setPreviousMatch] = useState<string | null>(null);
  if (matchKey !== previousMatch) {
    setPreviousMatch(matchKey);
    if (bestMatch && !research && !clickedTicker && !searching) {
      setWeekStart(mondayOfChicagoWeek(bestMatch.reportDate));
      setSelectedDay(foldWeekendReportDate(bestMatch.reportDate));
      setSelectedId(bestMatch.id);
    }
  }

  const byDay = useMemo(() => {
    const map = new Map<string, EarningsCalendarEvent[]>();
    for (const day of weekDays) map.set(day, []);
    for (const event of filtered) {
      const chipDay = foldWeekendReportDate(event.reportDate);
      map.get(chipDay)?.push(event);
    }
    return map;
  }, [filtered, weekDays]);

  const rawDayEvents = byDay.get(activeDay) ?? [];
  const selected =
    rawDayEvents.find((event) => event.id === selectedId) ??
    (bestMatch && bestMatch.id === selectedId ? bestMatch : null);
  const canonicalQuery = toCanonicalSymbol(searchNeedle);
  const queryTicker = canonicalQuery && looksLikeListedTicker(canonicalQuery) &&
    listed.has(canonicalQuery) ? canonicalQuery : null;
  const historyTicker = expanded ? clickedTicker || lookup?.ticker || selected?.ticker || (!searching && !searchMatches.length ? queryTicker : null) : null;
  const historyName = research?.name ?? selected?.companyName ?? lookup?.name ?? null;

  const fromCalendar = Boolean(selected);
  const historyForTicker = history?.ticker===historyTicker ? history : null;
  const rawHistory=useMemo(()=>lookup && lookup.ticker===historyTicker
    ? historyWithReports(historyForTicker,lookup) : historyForTicker,[lookup,historyForTicker,historyTicker]);
  const reactions=useEarningsReactions(expanded && !research ? rawDayEvents : [],rawHistory,today);
  const dayEvents=rawDayEvents.map(row=>{
    const reaction=row.reaction ?? reactions[row.ticker+":"+row.reportDate];
    return reaction ? {...row,reaction,session:reaction.session} : row;
  });
  const beforeOpen = dayEvents.filter((event) => event.session === "bmo" || event.session === "during");
  const afterClose = dayEvents.filter((event) => event.session === "amc");
  const unconfirmed = dayEvents.filter((event) => event.session === "unknown");
  const priorSession = reactionWindow(today,"bmo")!.baseline;
  const combinedHistory=rawHistory && {...rawHistory, quarters:rawHistory.quarters.map(row=>{
    const reaction=row.reaction ?? reactions[rawHistory.ticker+":"+row.reportDate];
    if (reaction) return {...row,reaction,session:reaction.session,reactionNextPercent:reaction.percent};
    // Hosted history can include a partial daily bar or an assumed after-close time.
    if (row.session==="unknown" || !row.reportDate || row.reportDate>=today ||
        (row.session==="amc" && row.reportDate>=priorSession)) return {...row,reactionNextPercent:null};
    return row;
  })};
  const historyLoading = Boolean(historyTicker && !combinedHistory);
  const latest = lookup?.reports.filter(row=>row.epsActual!=null).sort((a,b)=>b.reportDate.localeCompare(a.reportDate))[0];

  const latestReaction = latest && (latest.reaction ?? reactions[latest.ticker+":"+latest.reportDate]);
  const selectedReaction = selected && (selected.reaction ?? reactions[selected.ticker+":"+selected.reportDate]);
  useEffect(() => {
    if (!historyTicker) return;
    const controller = new AbortController();
    const { signal } = controller;
    // Debounce free-form ticker searches, not explicit calendar selections.
    const timer = window.setTimeout(async () => {
      let message = "History request failed.";
      try {
        const params = new URLSearchParams({ symbol: historyTicker });
        if (historyName) params.set("name", historyName);
        const response = await fetch(`/api/market/earnings/history?${params}`, {
          cache: "no-store",
          signal,
        });
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          message = body?.error ?? `History request failed (${response.status}).`;
          throw new Error(message);
        }
        const result = (await response.json()) as EarningsHistorySnapshot;
        if (!signal.aborted) setHistory(result);
      } catch {
        if (signal.aborted) return;
        setHistory({
          ticker: historyTicker,
          companyName: historyName,
          asOf: new Date().toISOString(),
          stale: false,
          usingFixtures: false,
          quarters: [],
          sources: {
            finnhub: { configured: true, ok: false, stale: false, fetchedAt: null, rowCount: 0, error: null },
            alphaVantage: { configured: true, ok: false, stale: false, fetchedAt: null, rowCount: 0, error: null },
            yahoo: { configured: true, ok: false, stale: false, fetchedAt: null, rowCount: 0, error: null },
          },
          error: message,
        });
      }
    }, fromCalendar ? 0 : 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [historyTicker, historyName, fromCalendar]);

  function selectId(id: string) {
    setClickedTicker(selectedId===id ? "" : events.find(row=>row.id===id)?.ticker ?? "");
    setSelectedId((current) => (current === id ? null : id));
  }

  function onQueryChange(next: string) {
    setSelectedId(null);
    setClickedTicker("");
    setQuery(next);
  }

  function jumpToDay(day:string) {
    onQueryChange("");
    setWeekStart(mondayOfChicagoWeek(day));
    setSelectedDay(foldWeekendReportDate(day));
  }

  function onSessionChange(value: SessionFilter) {
    setSessionFilter(value);
  }

  function onMarketCapChange(value: MarketCapFilter) {
    setMarketCapFilter(value);
  }

  function onAvgVolumeChange(value: AvgVolumeFilter) {
    setAvgVolumeFilter(value);
  }

  return (
    <Panel
      title="Earnings risk"
      bodyClassName="space-y-3 p-3"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {expanded && week && !partial && week.reports.length ? <StatusIndicator kind="healthy" label="Nasdaq" /> : data ? <SourceHealth data={data} /> : null}
          <ChipToggle
            pressed={expanded}
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
            className="normal-case tracking-[0.08em]"
          >
            {expanded ? "Collapse" : "Full calendar"}
            <ChevronDown
              aria-hidden="true"
              className={cn("size-3.5 transition-transform", expanded ? "rotate-180" : null)}
            />
          </ChipToggle>
        </div>
      }
    >
      {listingsFailed && !listings ? (
        <p role="status" className="text-[11px] text-[var(--state-warning)]">
          Nasdaq listings are temporarily unavailable.
        </p>
      ) : null}
      {!expanded ? (
        <div className="space-y-2">
          {(loading && !data) || listingsLoading ? (
            <p className="py-6 text-center text-[13px] text-[var(--ib-text-muted)]">
              Loading earnings calendar…
            </p>
          ) : null}
          {!loading && fetchError && !data ? (
            <p className="py-6 text-center text-[12px] text-[var(--state-warning)]">
              {fetchError}
            </p>
          ) : null}
          {fetchError && data ? (
            <p className="text-[11px] text-[var(--state-warning)]">{fetchError}</p>
          ) : null}
          {riskRows.length ? (
            <ul className="divide-y divide-[var(--ib-border-subtle)] border-y border-[var(--ib-border-subtle)]">
              {riskRows.map((event) => {
                const inBook = (inBookTickers ?? []).some(
                  (ticker) => ticker.toUpperCase() === event.ticker.toUpperCase(),
                );
                const onCoverage = (coverageTickers ?? []).some(
                  (ticker) => ticker.toUpperCase() === event.ticker.toUpperCase(),
                );
                return (
                  <li key={event.id} className="flex items-center gap-2 py-1.5">
                    <button
                      type="button"
                      className="w-14 shrink-0 text-left font-mono text-[12px] font-semibold text-[var(--ib-text-primary)] hover:text-[var(--ib-maroon-300)]"
                      data-chart-symbol={event.ticker}
                      onClick={() => onSelectSymbol?.(event.ticker)}
                    >
                      {event.ticker}
                    </button>
                    <span className="w-16 shrink-0 font-mono text-[10px] uppercase text-[var(--ib-text-muted)]">
                      {event.reportDate.slice(5)} {SESSION_LABEL[event.session]}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--ib-text-secondary)]">
                      {event.impliedMove
                        ? `${event.impliedMove.percent.toFixed(1)}% implied`
                        : "Implied —"}
                    </span>
                    {inBook ? <Badge tone="warn">Book</Badge> : null}
                    {onCoverage && !inBook ? <Badge tone="info">Cov</Badge> : null}
                  </li>
                );
              })}
            </ul>
          ) : data && listings ? (
            <p className="py-6 text-center text-[12px] text-[var(--ib-text-muted)]">
              No coverage, book, or high expected-move prints in the next session window.
            </p>
          ) : null}
        </div>
      ) : null}

      {expanded ? (
        <>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-[1_1_11rem]">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-[var(--ib-text-muted)]" />
          <input
            type="search"
            aria-label="Search earnings by ticker or company"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder="Search ticker or company"
            className="h-8 w-full min-w-0 rounded-[3px] border border-[var(--ib-border-strong)] bg-[var(--ib-surface-inset)] pr-2 pl-7 text-xs text-[var(--ib-text-primary)] placeholder:text-[var(--ib-text-muted)] focus:border-[var(--ib-border-control)] max-sm:min-h-11"
          />
        </label>
        {!research && (
          <div role="group" aria-label="Earnings session" className="flex overflow-hidden rounded-[3px] border border-[var(--ib-border-subtle)]">
            {(["all", "bmo", "amc"] as const).map((item) => (
              <button
                key={item}
                type="button"
                title={item === "all" ? "All sessions" : item === "bmo" ? "Before market open" : "After market close"}
                aria-pressed={sessionFilter === item}
                onClick={() => onSessionChange(item)}
                className={cn(
                  "h-[30px] px-2 font-mono text-[10px] uppercase max-sm:min-h-10",
                  sessionFilter === item
                    ? "bg-[var(--ib-surface-selected)] text-[var(--ib-text-primary)]"
                    : "text-[var(--ib-text-muted)] hover:bg-[var(--ib-surface-hover)] hover:text-[var(--ib-text-primary)]",
                )}
              >
                {item === "all" ? "All" : item.toUpperCase()}
              </button>
            ))}
          </div>
        )}
      </div>
      {research ? (
        <EarningsResearch key={research.ticker} lookup={research} quarters={combinedHistory?.quarters ?? []} upcoming={upcoming} today={today} clear={()=>onQueryChange("")}/>
      ) : (
      <>
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label="Previous week"
          onClick={() => jumpToDay(addChicagoDays(weekStart,-7))}
          className="shrink-0 rounded-[3px] border border-[var(--ib-border-subtle)] p-1 text-[var(--ib-text-secondary)] hover:text-[var(--ib-text-primary)]"
        >
          <ChevronLeft className="size-3.5" />
        </button>
        <p className="min-w-0 flex-1 text-center text-[13px] font-semibold text-[var(--ib-text-primary)]">
          Earnings scheduled for {formatLongDay(activeDay)}
        </p>
        <button
          type="button"
          aria-label="Next week"
          onClick={() => jumpToDay(addChicagoDays(weekStart,7))}
          className="shrink-0 rounded-[3px] border border-[var(--ib-border-subtle)] p-1 text-[var(--ib-text-secondary)] hover:text-[var(--ib-text-primary)]"
        >
          <ChevronRight className="size-3.5" />
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <input type="date" aria-label="Jump to earnings date" value={activeDay}
          className="min-h-7 rounded border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-inset)] px-1.5 font-mono text-[10px]"
          onChange={event => { const date=parseIsoDateOnly(event.target.value); if(date) jumpToDay(date); }} />
        <button type="button" onClick={()=>jumpToDay(today)}
          className="min-h-7 rounded border border-[var(--ib-border-subtle)] px-2 text-[11px] text-[var(--ib-text-secondary)] hover:text-[var(--ib-text-primary)]">Today</button>
      </div>
      <div className="grid grid-cols-5 gap-1">
        {weekDays.map((day) => {
          const count = byDay.get(day)?.length ?? 0;
          const active = activeDay === day;
          return (
            <button
              key={day}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setClickedTicker("");
                setSelectedDay(day);
                setSelectedId(null);
              }}
              className={cn(
                "rounded-[4px] border px-2 py-1.5 text-center transition-colors",
                active
                  ? "border-[var(--ib-maroon-500)] bg-[var(--ib-surface-selected)]"
                  : "border-[var(--ib-border-subtle)] bg-[var(--ib-surface-inset)] hover:border-[var(--ib-border-control)]",
              )}
            >
              <span
                className={cn(
                  "block font-mono text-[10px] uppercase tracking-[0.06em]",
                  day === today
                    ? "font-semibold text-[var(--ib-maroon-300)]"
                    : "text-[var(--ib-text-secondary)]",
                )}
              >
                {formatChipDay(day)}
              </span>
              <span className="mt-1 block font-mono text-[12px] tabular-nums text-[var(--ib-text-primary)]">
                {count}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-[10px] uppercase tracking-[0.07em] text-[var(--ib-text-muted)]">
          {dayEvents.length} compan{dayEvents.length === 1 ? "y" : "ies"} · {beforeOpen.length}{" "}
          before open · {afterClose.length} after close
          {unconfirmed.length ? ` · ${unconfirmed.length} unconfirmed` : ""}
          {` · ${display.visible.length} shown / ${display.inSelectedWindow} this week`}
          {searchNeedle
            ? ` · ${searchMatches.length} search match${searchMatches.length === 1 ? "" : "es"}`
            : ""}
          {display.hiddenByFilters
            ? ` · ${display.hiddenByFilters} hidden by filters`
            : ""}
          {sizeFilterActive && display.hiddenUnknownSize
            ? ` · ${display.hiddenUnknownSize} unknown size`
            : ""}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          <label className="sr-only" htmlFor="earnings-market-cap-filter">
            Market cap filter
          </label>
          <select
            id="earnings-market-cap-filter"
            value={marketCapFilter}
            onChange={(event) =>
              onMarketCapChange(event.target.value as MarketCapFilter)
            }
            className={FILTER_SELECT_CLASS}
          >
            {MARKET_CAP_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor="earnings-avg-volume-filter">
            Average volume filter
          </label>
          <select
            id="earnings-avg-volume-filter"
            value={avgVolumeFilter}
            onChange={(event) =>
              onAvgVolumeChange(event.target.value as AvgVolumeFilter)
            }
            className={FILTER_SELECT_CLASS}
          >
            {AVG_VOLUME_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>



      {searching && searchNeedle ? <p role="status" className="text-xs text-[var(--ib-text-muted)]">Looking up earnings...</p> : null}
      {lookup && (latest || lookup.forecast) ? (
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 rounded border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-inset)] px-3 py-2 text-[12px]">
          <strong data-chart-symbol={lookup.ticker}>{lookup.ticker}</strong>
          {lookup.forecast && <span>Next EPS est. <strong>{formatEps(lookup.forecast.estimate)}</strong> &middot; {lookup.forecast.date ? "Expected " + lookup.forecast.date : "Date pending"} &middot; Quarter ending {lookup.forecast.period}</span>}
          {latest && <span>{latest.reportDate} &middot; EPS actual <strong>{formatEps(latest.epsActual)}</strong> vs. est. {formatEps(latest.epsEstimate)}</span>}
          {latestReaction && <EarningsReactionValue reaction={latestReaction} />}
        </div>
      ) : null}
      {partial || searchFailed ? <p className="text-[11px] text-[var(--ib-text-muted)]">Some earnings data could not be refreshed.</p> : null}
      {(weekLoading || listingsLoading) && !dayEvents.length && !lookup ? (
        <p className="py-8 text-center text-[13px] text-[var(--ib-text-muted)]">
          Loading earnings calendar…
        </p>
      ) : null}

      {listings && !weekLoading && !searching && !dayEvents.length && !selected && !latest && !lookup?.forecast ? (
        <p className="rounded-[4px] border border-dashed border-[var(--ib-border-subtle)] px-3 py-8 text-center text-[12px] text-[var(--ib-text-muted)]">
          {fetchError && !week
            ? fetchError
            : searchNeedle && searchMatches.length === 0
              ? `No companies match “${searchNeedle}” in the loaded calendar window.`
              : searchNeedle && searchMatches.length > 0
                ? `“${searchNeedle}” is on the calendar, but not on ${formatLongDay(activeDay)} with the current filters.`
                : "No companies on the calendar for this day."}
        </p>
      ) : null}

      {beforeOpen.length || afterClose.length ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-3">
          <SessionColumn
            title="Before the Open"
            icon={<Sun className="size-3.5 text-[var(--state-warning)]" aria-hidden="true" />}
            events={beforeOpen}
            selectedId={selectedId}
            onSelect={selectId}
            onSelectSymbol={onSelectSymbol}
          />
          <SessionColumn
            title="After the Close"
            icon={<Moon className="size-3.5 text-[var(--state-info)]" aria-hidden="true" />}
            events={afterClose}
            selectedId={selectedId}
            onSelect={selectId}
            onSelectSymbol={onSelectSymbol}
          />
        </div>
      ) : null}

      {unconfirmed.length ? (
        <SessionColumn
          title="Time not confirmed"
          icon={<CalendarDays className="size-3.5 text-[var(--ib-text-muted)]" aria-hidden="true" />}
          events={unconfirmed}
          selectedId={selectedId}
          onSelect={selectId}
          onSelectSymbol={onSelectSymbol}
        />
      ) : null}

      {selected ? (
        <div className="rounded-[4px] border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-inset)] px-3 py-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-mono text-[9px] uppercase tracking-[0.08em] text-[var(--ib-text-muted)]">
                <span data-chart-symbol={selected.ticker}>{selected.ticker}</span> · {SESSION_LABEL[selectedReaction?.session ?? selected.session]} ·{" "}
                {selected.fiscalPeriod ?? "Estimates"}
              </p>
              <h3 className="mt-0.5 text-[13px] font-semibold text-[var(--ib-text-primary)]">
                {selected.companyName ?? selected.ticker}
              </h3>
              {selected.conflicted ? (
                <p className="mt-1 text-[11px] text-[var(--state-warning)]">
                  Providers disagree on the report date. Showing {selected.reportDate}
                  {selected.alternativeReportDate
                    ? `; also ${selected.alternativeReportDate}`
                    : ""}
                  .
                </p>
              ) : null}
            </div>
            <button
              type="button"
              aria-label="Close earnings detail"
              onClick={() => {setSelectedId(null);setClickedTicker("");}}
              className="rounded-[3px] p-1 text-[var(--ib-text-muted)] hover:bg-[var(--ib-surface-hover)] hover:text-[var(--ib-text-primary)]"
            >
              <X className="size-3.5" />
            </button>
          </div>
          <dl className="mt-2 grid grid-cols-2 gap-2 border-t border-[var(--ib-border-subtle)] pt-2 font-mono text-[10px] sm:grid-cols-4">
            <div>
              <dt className="text-[var(--ib-text-muted)]">EPS actual / est.</dt>
              <dd className="mt-0.5 text-[var(--ib-text-primary)]">
                {formatEps(selected.epsActual)} / {formatEps(selected.epsEstimate)}
              </dd>
            </div>
            <div>
              <dt className="text-[var(--ib-text-muted)]">Report date</dt>
              <dd className="mt-0.5 text-[var(--ib-text-primary)]">
                {selected.reportDate}
              </dd>
            </div>
            <div>
              <dt className="text-[var(--ib-text-muted)]">Rev actual / est.</dt>
              <dd className="mt-0.5 text-[var(--ib-text-primary)]">
                {formatCompactCurrency(selected.revenueActual)} /{" "}
                {formatCompactCurrency(selected.revenueEstimate)}
              </dd>
            </div>
            <div>
              <dt className="text-[var(--ib-text-muted)]">Last / cap / ADV</dt>
              <dd className="mt-0.5 text-[var(--ib-text-primary)]">
                {formatPrice(selected.lastPrice, selected.ticker)} ·{" "}
                {formatCompactCurrency(selected.marketCap)} · {formatVolume(selected.avgVolume)}
              </dd>
            </div>
          </dl>
          {selectedReaction ? <div className="mt-2 flex gap-2 text-[12px]">Stock move &middot; {selectedReaction.date} <EarningsReactionValue reaction={selectedReaction} /></div> : selected.impliedMove ? (
            <dl className="mt-2 grid grid-cols-2 gap-2 border-t border-[var(--ib-border-subtle)] pt-2 font-mono text-[10px] sm:grid-cols-4">
              <div>
                <dt className="text-[var(--ib-text-muted)]">Expected move</dt>
                <dd className="mt-0.5 text-[var(--ib-text-primary)]">
                  {selected.impliedMove.percent.toFixed(1)}% / $
                  {selected.impliedMove.dollars.toFixed(2)}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--ib-text-muted)]">ATM strike</dt>
                <dd className="mt-0.5 text-[var(--ib-text-primary)]">
                  {selected.impliedMove.strike.toFixed(1)}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--ib-text-muted)]">Call / put mid</dt>
                <dd className="mt-0.5 text-[var(--ib-text-primary)]">
                  {selected.impliedMove.callMid.toFixed(2)} / {selected.impliedMove.putMid.toFixed(2)}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--ib-text-muted)]">Expiry used</dt>
                <dd className="mt-0.5 text-[var(--ib-text-primary)]">
                  {selected.impliedMove.expiry}
                </dd>
              </div>
            </dl>
          ) : selected.reportDate >= today && selected.epsActual == null ? (
            <p className="mt-2 text-[11px] text-[var(--ib-text-muted)]">
              Expected move unavailable for this release.
            </p>
          ) : null}
          <p className="mt-2 text-[10px] leading-4 text-[var(--ib-text-muted)]">
            {selected.coverageNotes}
            {selected.impliedMove && " Options via "+(selected.impliedMove.source==="nasdaq_options"?"Nasdaq":"Yahoo")+" through "+selected.impliedMove.expiry+"."}
          </p>
          <EarningsHistoryPanel
            key={selected.ticker}
            ticker={selected.ticker}
            companyName={selected.companyName}
            data={combinedHistory?.ticker === selected.ticker ? combinedHistory : null}
            loading={historyLoading}
          />
        </div>
      ) : historyTicker ? (
        <div className="rounded-[4px] border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-inset)] px-3 py-2.5">
          <p className="font-mono text-[9px] uppercase tracking-[0.08em] text-[var(--ib-text-muted)]">
            <span data-chart-symbol={historyTicker}>{historyTicker}</span> · next and previous prints
          </p>
          <EarningsHistoryPanel
            key={historyTicker}
            ticker={historyTicker}
            companyName={historyName}
            data={combinedHistory}
            loading={historyLoading}
          />
        </div>
      ) : null}

      <p className="text-[10px] leading-4 text-[var(--ib-text-muted)]">
        Stock move compares the prior regular close with the first trading session after release. Nasdaq prices and EPS. Timing from the calendar and OptionSlam. Dates may change. Implied move is the at-the-money call and put midpoint total divided by spot, through the displayed expiry.
      </p>
      </>
      )}
        </>
      ) : null}
    </Panel>
  );
}
