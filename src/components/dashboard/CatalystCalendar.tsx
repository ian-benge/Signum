"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { fromZonedTime } from "date-fns-tz";
import { ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Panel } from "@/components/ui/Panel";
import {
  applyCalendarPrints,
  catalystMarket,
  chicagoEventDay,
  chicagoWeekDays,
  mergeCatalystWeekEvents,
  sundayOfChicagoDate,
} from "@/lib/market-data/catalyst-calendar";
import { catalystFigures } from "@/lib/market-data/catalyst-prints";
import { addCalendarDays, parseIsoDateOnly } from "@/lib/market-data/earnings/window";
import type { NormalizedCalendarEvent } from "@/lib/providers/types";
import { CHICAGO_TZ, chicagoDateString } from "@/lib/scheduling/chicago-schedule";
import { formatMarketTime } from "@/lib/utils/format";
import { cn } from "@/lib/utils/cn";

const MARKETS = [
  "USD",
  "EUR",
  "GBP",
  "JPY",
  "AUD",
  "CAD",
  "CHF",
  "NZD",
  "CNY",
  "ALL",
] as const;

type Market = (typeof MARKETS)[number];

type WeekResult =
  | { week: string; events: NormalizedCalendarEvent[]; prints?: NormalizedCalendarEvent[]; partial: boolean }
  | { week: string; unavailable: true };

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function impactTone(event: NormalizedCalendarEvent) {
  if (event.category === "other" && /holiday/i.test(event.title)) {
    return "holiday" as const;
  }
  if (event.importance === "high") return "high" as const;
  if (event.importance === "medium") return "medium" as const;
  if (event.importance === "low") return "low" as const;
  return "unrated" as const;
}

const IMPACT_DOT: Record<ReturnType<typeof impactTone>, string> = {
  high: "bg-[var(--market-negative)]",
  medium: "bg-[color-mix(in_oklab,var(--state-warning)_85%,white)]",
  low: "bg-[var(--state-warning)]",
  holiday: "bg-[var(--ib-text-muted)]",
  unrated: "bg-[var(--ib-border-control)]",
};

function dayNumber(iso: string) {
  return Number(iso.slice(8, 10));
}

function formatWeekRange(start: string) {
  const end = addCalendarDays(start, 6);
  const fmt = (iso: string) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: CHICAGO_TZ,
      month: "short",
      day: "numeric",
    }).format(fromZonedTime(`${iso}T12:00:00`, CHICAGO_TZ));
  return start.slice(0, 4) === end.slice(0, 4)
    ? `${fmt(start)} – ${fmt(end)}, ${end.slice(0, 4)}`
    : `${fmt(start)}, ${start.slice(0, 4)} – ${fmt(end)}, ${end.slice(0, 4)}`;
}

function matchesMarket(event: NormalizedCalendarEvent, market: Market) {
  if (market === "ALL") return true;
  return catalystMarket(event.country) === market;
}

function impactBadge(impact: ReturnType<typeof impactTone>) {
  if (impact === "high") return "warn" as const;
  if (impact === "medium") return "info" as const;
  return "neutral" as const;
}

export function CatalystCalendar({
  events,
}: {
  events: NormalizedCalendarEvent[];
}) {
  const [market, setMarket] = useState<Market>("USD");
  const [marketOpen, setMarketOpen] = useState(false);
  const [requestedWeek, setRequestedWeek] = useState<string | null>(null);
  const [weekResult, setWeekResult] = useState<WeekResult | null>(null);
  const [requestedDay, setSelectedDay] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const marketRef = useRef<HTMLDivElement>(null);
  const now = new Date().getTime();
  const today = chicagoDateString(new Date(now));
  const thisWeek = sundayOfChicagoDate(today);
  const weekStart = requestedWeek ?? thisWeek;
  const week = chicagoWeekDays(weekStart);
  const result = weekResult?.week === weekStart ? weekResult : null;

  function showWeek(day: string | null, selectDay = false) {
    setRequestedWeek(day ? sundayOfChicagoDate(day) : null);
    setSelectedDay(selectDay ? day : null);
    setSelectedId(null);
  }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let loading = false;
    async function loadWeek(refresh = false) {
      if (loading) return;
      loading = true;
      try {
        const response = await fetch(`/api/dashboard/catalysts?week=${weekStart}`, {
          cache: "no-store",
          signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        });
        if (!response.ok) throw new Error("Calendar unavailable");
        const latest = (await response.json()) as WeekResult;
        if (!signal.aborted) setWeekResult(latest);
      } catch {
        if (!signal.aborted && !refresh) setWeekResult({ week: weekStart, unavailable: true });
      } finally {
        loading = false;
      }
    }
    void loadWeek();
    function refreshVisibleWeek() {
      if (!document.hidden) void loadWeek(true);
    }
    const current = weekStart === thisWeek;
    const timer = current ? window.setInterval(refreshVisibleWeek, 60_000) : undefined;
    if (current) document.addEventListener("visibilitychange", refreshVisibleWeek);
    return () => {
      document.removeEventListener("visibilitychange", refreshVisibleWeek);
      controller.abort();
      window.clearInterval(timer);
    };
  }, [weekStart, thisWeek]);

  const filtered = useMemo(() => {
    const snapshot = events.filter((event) => week.includes(chicagoEventDay(event)));
    const fetched = result && "events" in result ? result.events : [];
    const prints = result && "events" in result ? result.prints : [];
    return applyCalendarPrints(mergeCatalystWeekEvents(fetched, snapshot), prints)
      .filter((event) => matchesMarket(event, market));
  }, [events, market, result, week]);

  const byDay = useMemo(() => {
    const map = new Map<string, NormalizedCalendarEvent[]>();
    for (const day of week) map.set(day, []);
    for (const event of filtered) {
      const key = chicagoEventDay(event);
      const list = map.get(key);
      if (list) list.push(event);
    }
    return map;
  }, [filtered, week]);

  const selectedDay =
    (requestedDay && week.includes(requestedDay) ? requestedDay : null) ??
    (byDay.get(today)?.length ? today : null) ??
    week.find((day) => byDay.get(day)?.length) ??
    (week.includes(today) ? today : week[0]);

  useEffect(() => {
    if (!marketOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMarketOpen(false);
    }
    function onPointer(event: MouseEvent) {
      if (!marketRef.current?.contains(event.target as Node)) {
        setMarketOpen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointer);
    };
  }, [marketOpen]);

  const dayEvents = selectedDay ? (byDay.get(selectedDay) ?? []) : [];
  const selected =
    dayEvents.find((event) => event.id === selectedId) ?? null;

  return (
    <Panel
      title="Catalyst radar"
      description={`${market === "ALL" ? "All markets" : `${market} market`} · Scheduled economic releases`}
      bodyClassName="space-y-3 p-3"
      actions={
        <div className="flex items-center gap-2">
          <div ref={marketRef} className="relative">
            <button
              type="button"
              aria-expanded={marketOpen}
              aria-haspopup="listbox"
              aria-label="Catalyst market"
              onClick={() => setMarketOpen((open) => !open)}
              className={cn(
                "inline-flex min-h-8 max-sm:min-h-11 items-center gap-1.5 rounded-[3px] border px-2 font-mono text-[10px]",
                marketOpen
                  ? "border-[var(--ib-border-control)] bg-[var(--ib-surface-3)] text-[var(--ib-text-primary)]"
                  : "border-[var(--ib-border-subtle)] bg-transparent text-[var(--ib-text-secondary)] hover:text-[var(--ib-text-primary)]",
              )}
            >
              {market}
              <ChevronDown
                aria-hidden="true"
                className={cn("size-3 transition-transform", marketOpen && "rotate-180")}
              />
            </button>
            {marketOpen ? (
              <ul
                role="listbox"
                aria-label="Markets"
                className="absolute right-0 z-20 mt-1 max-h-64 min-w-[88px] overflow-auto rounded-[5px] border border-[var(--ib-border-strong)] bg-[var(--ib-surface-3)] py-1 shadow-[var(--shadow-float)]"
              >
                {MARKETS.map((item) => (
                  <li key={item}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={market === item}
                      onClick={() => {
                        if (item !== market) setSelectedId(null);
                        setMarket(item);
                        setMarketOpen(false);
                      }}
                      className={cn(
                        "flex w-full min-h-8 max-sm:min-h-11 px-2.5 py-1.5 text-left font-mono text-[10px]",
                        market === item
                          ? "bg-[var(--ib-surface-selected)] text-[var(--ib-text-primary)]"
                          : "text-[var(--ib-text-secondary)] hover:bg-[var(--ib-surface-hover)] hover:text-[var(--ib-text-primary)]",
                      )}
                    >
                      {item}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      }
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label="Previous week"
          onClick={() => showWeek(addCalendarDays(weekStart, -7))}
          className="shrink-0 rounded-[3px] border border-[var(--ib-border-subtle)] p-1 text-[var(--ib-text-secondary)] hover:text-[var(--ib-text-primary)]"
        >
          <ChevronLeft className="size-3.5" />
        </button>
        <p aria-live="polite" className="min-w-0 flex-1 text-center text-[12px] font-semibold text-[var(--ib-text-primary)]">
          {formatWeekRange(weekStart)}
        </p>
        <button
          type="button"
          aria-label="Next week"
          onClick={() => showWeek(addCalendarDays(weekStart, 7))}
          className="shrink-0 rounded-[3px] border border-[var(--ib-border-subtle)] p-1 text-[var(--ib-text-secondary)] hover:text-[var(--ib-text-primary)]"
        >
          <ChevronRight className="size-3.5" />
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <input
          type="date"
          aria-label="Jump to date"
          value={selectedDay}
          onChange={(event) => {
            const day = parseIsoDateOnly(event.target.value);
            if (day) showWeek(day, true);
          }}
          className="min-h-7 rounded border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-inset)] px-1.5 font-mono text-[10px]"
        />
        <button
          type="button"
          onClick={() => showWeek(null)}
          className="min-h-7 rounded border border-[var(--ib-border-subtle)] px-2 text-[11px] text-[var(--ib-text-secondary)] hover:text-[var(--ib-text-primary)]"
        >
          This week
        </button>
      </div>

      <div className="grid grid-cols-7 gap-1">
        {WEEKDAYS.map((label) => (
          <div
            key={label}
            className="px-0.5 text-center font-mono text-[8px] uppercase tracking-[0.08em] text-[var(--ib-text-muted)]"
          >
            {label}
          </div>
        ))}
        {week.map((day) => {
          const dayList = byDay.get(day) ?? [];
          const active = day === selectedDay;
          const isToday = day === today;
          const high = dayList.some((event) => impactTone(event) === "high");
          return (
            <button
              key={day}
              type="button"
              aria-label={`${day}, ${dayList.length} ${dayList.length === 1 ? "release" : "releases"}`}
              aria-pressed={active}
              onClick={() => {
                setSelectedDay(day);
                setSelectedId(null);
              }}
              className={cn(
                "flex min-h-[56px] flex-col rounded-[4px] border px-1 py-1 text-left transition-colors sm:min-h-[72px]",
                active
                  ? "border-[var(--ib-maroon-500)] bg-[var(--ib-surface-selected)]"
                  : "border-[var(--ib-border-subtle)] bg-[var(--ib-surface-inset)] hover:border-[var(--ib-border-control)]",
              )}
            >
              <span
                className={cn(
                  "font-mono text-[10px] tabular-nums",
                  isToday
                    ? "font-semibold text-[var(--ib-maroon-300)]"
                    : "text-[var(--ib-text-secondary)]",
                )}
              >
                {dayNumber(day)}
              </span>
              <span className="mt-1 flex flex-wrap gap-0.5">
                {dayList.slice(0, 4).map((event) => (
                  <span
                    key={event.id}
                    className={cn("size-1.5 rounded-full", IMPACT_DOT[impactTone(event)])}
                  />
                ))}
              </span>
              {dayList.length ? (
                <span
                  className={cn(
                    "mt-auto font-mono text-[8px] tabular-nums",
                    high ? "text-[var(--state-warning)]" : "text-[var(--ib-text-muted)]",
                  )}
                >
                  {dayList.length}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div>
        <p className="mb-1.5 font-mono text-[9px] uppercase tracking-[0.08em] text-[var(--ib-maroon-300)]">
          {selectedDay
            ? new Intl.DateTimeFormat("en-US", {
                timeZone: CHICAGO_TZ,
                weekday: "long",
                month: "short",
                day: "numeric",
              }).format(fromZonedTime(`${selectedDay}T12:00:00`, CHICAGO_TZ))
            : "Select a day"}
        </p>
        {dayEvents.length ? (
          <ul className="divide-y divide-[var(--ib-border-subtle)] rounded-[4px] border border-[var(--ib-border-subtle)]">
            {dayEvents.map((event) => {
              const impact = impactTone(event);
              const open = event.id === selectedId;
              const { actual, estimate } = catalystFigures(event, now);
              return (
                <li key={event.id}>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() =>
                      setSelectedId((current) =>
                        current === event.id ? null : event.id,
                      )
                    }
                    className={cn(
                      "flex w-full items-start gap-2 px-2.5 py-2 text-left hover:bg-[var(--ib-surface-hover)]",
                      open && "bg-[var(--ib-surface-hover)]",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn("mt-1.5 size-2 shrink-0 rounded-full", IMPACT_DOT[impact])}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 font-mono text-[10px] text-[var(--ib-text-muted)]">
                        <time dateTime={event.scheduledAt}>
                          {formatMarketTime(event.scheduledAt)}
                        </time>
                        <span>{event.country ?? market}</span>
                        <span className="ml-auto">
                          <Badge tone={impactBadge(impact)}>
                            {impact === "holiday" ? "Holiday" : impact}
                          </Badge>
                        </span>
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                        <span className="text-[12px] font-medium text-[var(--ib-text-primary)]">
                          {event.title}
                        </span>
                        {actual || estimate ? (
                          <span className="flex flex-wrap gap-x-2 font-mono text-[11px] tabular-nums text-[var(--ib-text-secondary)]">
                            {actual && <span className="whitespace-nowrap text-[var(--ib-text-primary)]">Actual <strong>{actual}</strong></span>}
                            {estimate && <span className="whitespace-nowrap">Est. {estimate}</span>}
                          </span>
                        ) : null}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="rounded-[4px] border border-dashed border-[var(--ib-border-subtle)] px-3 py-6 text-center text-[12px] text-[var(--ib-text-muted)]">
            {!result ? "Loading calendar…" : "unavailable" in result
              ? "Calendar update unavailable."
              : result.partial && !filtered.length ? "No events found. Some schedules were unavailable."
                : filtered.length ? "No published events for this day." : "No published events for this week and market."}
          </p>
        )}
      </div>

      {selected ? (
        <div className="rounded-[4px] border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-inset)] px-3 py-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-mono text-[9px] uppercase tracking-[0.08em] text-[var(--ib-text-muted)]">
                Event detail
              </p>
              <h3 className="mt-0.5 text-[13px] font-semibold text-[var(--ib-text-primary)]">
                {selected.title}
              </h3>
            </div>
            <button
              type="button"
              aria-label="Close event detail"
              onClick={() => setSelectedId(null)}
              className="rounded-[3px] p-1 text-[var(--ib-text-muted)] hover:bg-[var(--ib-surface-hover)] hover:text-[var(--ib-text-primary)]"
            >
              <X className="size-3.5" />
            </button>
          </div>
          <p className="mt-1 font-mono text-[10px] text-[var(--ib-text-secondary)]">
            {formatMarketTime(selected.scheduledAt)} · {selected.country ?? "—"} ·{" "}
            {selected.category.replaceAll("_", " ")} · {selected.providerName}
          </p>
          {selected.coverageNotes ? (
            <p className="mt-2 text-[10px] leading-4 text-[var(--ib-text-muted)]">
              {selected.coverageNotes}
            </p>
          ) : null}
        </div>
      ) : null}

      <p className="text-[10px] leading-4 text-[var(--ib-text-muted)]">
        Published schedules can change.{" "}
        <a
          href="https://www.nasdaq.com/market-activity/economic-calendar"
          className="text-[var(--ib-maroon-300)] underline-offset-2 hover:underline"
          target="_blank"
          rel="noreferrer"
        >
          Nasdaq
        </a>
        {" · "}
        <a
          href="https://www.forexfactory.com/calendar"
          className="text-[var(--ib-maroon-300)] underline-offset-2 hover:underline"
          target="_blank"
          rel="noreferrer"
        >
          Forex Factory
        </a>
        {" · "}
        Stored history, Finnhub where available, and official releases
        {result && "partial" in result && result.partial ? " · Some schedules could not be refreshed" : ""}
      </p>
    </Panel>
  );
}
