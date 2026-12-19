import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { calendarPrint } from "@/lib/market-data/catalyst-prints";
import { addCalendarDays } from "@/lib/market-data/earnings/window";
import type { NormalizedCalendarEvent } from "@/lib/providers/types";
import { CHICAGO_TZ, chicagoDateString } from "@/lib/scheduling/chicago-schedule";

export const CATALYST_LOOKBACK_DAYS = 365;
export const CATALYST_LOOKAHEAD_DAYS = 90;
export const CATALYST_FILL_CHUNK_DAYS = 90;

export function chicagoEventDay(event: NormalizedCalendarEvent): string {
  return chicagoDateString(new Date(event.scheduledAt));
}

const COUNTRY_MARKETS: Record<string, string> = {
  US: "USD", EU: "EUR", EA: "EUR", GB: "GBP", UK: "GBP", JP: "JPY",
  AU: "AUD", CA: "CAD", CH: "CHF", NZ: "NZD", CN: "CNY",
};

export function catalystMarket(country: string | undefined) {
  const key = country?.trim().toUpperCase() ?? "";
  return COUNTRY_MARKETS[key] ?? key;
}

export function sundayOfChicagoDate(isoDate: string): string {
  const noon = fromZonedTime(`${isoDate}T12:00:00`, CHICAGO_TZ);
  const weekday = Number(formatInTimeZone(noon, CHICAGO_TZ, "i"));
  const sundayOffset = weekday === 7 ? 0 : -weekday;
  return addCalendarDays(isoDate, sundayOffset);
}

export function chicagoWeekDays(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, index) => addCalendarDays(weekStart, index));
}

const RELEASE_NAMES: Array<[RegExp, string]> = [
  [/consumer price index|\b(?:core )?cpi\b/i, "cpi"],
  [/producer price index|\b(?:core )?ppi\b/i, "ppi"],
  [/^employment situation$|non.?farm payroll|non.?farm employment change|average hourly earnings|^unemployment rate$/i, "employment"],
  [/job openings and labor turnover|\bjolts\b/i, "jolts"],
  [/personal income and outlays|\bpce price index\b/i, "pce"],
  [/\bgdp\b|gross domestic product/i, "gdp"],
  [/fomc (?:policy decision|statement)|federal funds rate|fed interest rate decision/i, "fed-decision"],
  [/bank of (?:england|canada) (?:rate|interest rate) decision|^interest rate decision$|^overnight rate$|^official bank rate$/i, "rate-decision"],
  [/advance monthly sales for retail|\bretail sales\b/i, "retail-sales"],
  [/^new residential construction|\bhousing starts\b|^building permits\b/i, "housing-starts"],
  [/durable goods/i, "durable-goods"],
  [/u\.s\. international trade in goods and services|^trade balance$/i, "trade"],
  [/^new residential sales|^new home sales/i, "new-home-sales"],
];

function releaseName(event: NormalizedCalendarEvent) {
  return RELEASE_NAMES.find(([pattern]) => pattern.test(event.title))?.[1];
}

// These are individual series, unlike the broader schedule families above.
const USD_SERIES: Record<string, string> = {
  "unemployment claims": "initial jobless claims",
  "non-farm employment change": "nonfarm payrolls",
  "federal funds rate": "fed interest rate decision",
  "philly fed manufacturing index": "philadelphia fed manufacturing index",
  "empire state manufacturing index": "ny empire state manufacturing index",
  "import prices": "import price index",
  "export prices": "export price index",
  "flash manufacturing pmi": "s&p global manufacturing pmi",
  "flash services pmi": "s&p global services pmi",
  "cb leading index": "us leading index",
  "prelim uom consumer sentiment": "michigan consumer sentiment",
  "revised uom consumer sentiment": "michigan consumer sentiment",
  "prelim uom inflation expectations": "michigan 1-year inflation expectations",
  "revised uom inflation expectations": "michigan 1-year inflation expectations",
  "advance gdp": "gdp",
  "prelim gdp": "gdp",
  "final gdp": "gdp",
};

function seriesKey(event: NormalizedCalendarEvent) {
  const market = catalystMarket(event.country);
  const title = event.title.trim().toLowerCase().replace(/\s+\(?([myq])(?:o|\/)\1\)?$/, "");
  const series = market === "USD" ? USD_SERIES[title] ?? title : title;
  return `${market}|${Date.parse(event.scheduledAt)}|${series}`;
}

function matchPrint(event: NormalizedCalendarEvent, candidates: NormalizedCalendarEvent[]) {
  // Nasdaq can omit the MoM/YoY suffix. Never pick a row by order or magnitude.
  for (const field of ["consensus", "previous"] as const) {
    const reference = calendarPrint(event[field], event.units);
    if (reference?.value == null) continue;
    const matches = candidates.filter((candidate) => {
      const print = calendarPrint(candidate[field], candidate.units);
      return print?.unit === reference.unit && print?.value === reference.value;
    });
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) candidates = matches;
  }
}

function groupBySeries(events: NormalizedCalendarEvent[]) {
  const groups = new Map<string, NormalizedCalendarEvent[]>();
  for (const event of events) {
    const key = seriesKey(event);
    const group = groups.get(key) ?? [];
    group.push(event);
    groups.set(key, group);
  }
  return groups;
}

/** Match after combining the weekly endpoint with the dashboard's local snapshot. */
export function applyCalendarPrints(
  events: NormalizedCalendarEvent[],
  prints: NormalizedCalendarEvent[] = [],
) {
  if (!prints.length) return events;
  const groups = groupBySeries(prints);
  const scheduled = groupBySeries(events);
  const matched = new Map<NormalizedCalendarEvent, NormalizedCalendarEvent>();
  const extra: NormalizedCalendarEvent[] = [];
  for (const [key, group] of groups) {
    const releases = scheduled.get(key);
    if (!releases) {
      // Include consensus releases even in weeks covered only by agency schedules.
      const estimates = group.filter((row) => row.consensus != null);
      if (estimates.length === 1) extra.push(estimates[0]);
      continue;
    }
    if (releases.length === 1 && group.length === 1) {
      matched.set(releases[0], group[0]);
      continue;
    }
    // One unlabeled print cannot be assigned to two different periods.
    const choices = releases.map((event) => matchPrint(event, group));
    choices.forEach((print, i) => {
      if (print && choices.indexOf(print) === choices.lastIndexOf(print)) {
        matched.set(releases[i], print);
      }
    });
  }
  const enriched = events.map((event) => {
    const print = matched.get(event);
    if (!print) return event;
    const addActual = event.actual == null && print.actual != null;
    const addEstimate = event.consensus == null && print.consensus != null;
    if (!addActual && !addEstimate) return event;
    return {
      ...event,
      actual: event.actual ?? print.actual,
      consensus: event.consensus ?? print.consensus,
      providerName: `${event.providerName} · ${print.providerName}`,
    };
  });
  return mergeCatalystWeekEvents(enriched, extra);
}

/** Merge one week without dropping unrelated releases on an overlapping day. */
export function mergeCatalystWeekEvents(
  preferred: readonly NormalizedCalendarEvent[],
  extra: readonly NormalizedCalendarEvent[],
): NormalizedCalendarEvent[] {
  const events = new Map<string, NormalizedCalendarEvent>();
  for (const event of [...preferred, ...extra]) {
    const market = catalystMarket(event.country);
    const key = `${market}|${Date.parse(event.scheduledAt)}|${event.title.trim().toLowerCase()}`;
    const old = events.get(key);
    if (!old) events.set(key, event);
    else events.set(key, {
      ...old,
      actual: old.actual ?? event.actual,
      consensus: old.consensus ?? event.consensus,
      previous: old.previous ?? event.previous,
    });
  }
  const vendorReleases = new Set(
    [...events.values()].flatMap((event) => {
      const family = releaseName(event);
      return event.sourceQuality === "secondary" && family
        ? [`${catalystMarket(event.country)}|${Date.parse(event.scheduledAt)}|${family}`] : [];
    }),
  );
  return [...events.values()]
    .filter((event) => event.sourceQuality !== "primary" ||
      !vendorReleases.has(`${catalystMarket(event.country)}|${Date.parse(event.scheduledAt)}|${releaseName(event)}`))
    .sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt));
}

export function catalystWeekBounds(
  eventDays: readonly string[],
  today = chicagoDateString(new Date()),
): { earliest: string; latest: string } {
  const thisWeek = sundayOfChicagoDate(today);
  let earliest = thisWeek;
  let latest = thisWeek;
  for (const day of eventDays) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const start = sundayOfChicagoDate(day);
    if (start < earliest) earliest = start;
    if (start > latest) latest = start;
  }
  return { earliest, latest };
}

/** Prefer `preferred` on any Chicago date it covers; keep `fill` for the rest. */
export function mergePreferredCalendarEvents(
  preferred: readonly NormalizedCalendarEvent[],
  fill: readonly NormalizedCalendarEvent[],
): NormalizedCalendarEvent[] {
  const preferredDays = new Set(preferred.map(chicagoEventDay));
  const extra = fill.filter((event) => !preferredDays.has(chicagoEventDay(event)));
  return [...preferred, ...extra].sort(
    (a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt),
  );
}

export function catalystFillWindows(now = new Date()): Array<{ start: string; end: string }> {
  const today = chicagoDateString(now);
  const from = addCalendarDays(today, -CATALYST_LOOKBACK_DAYS);
  const to = addCalendarDays(today, CATALYST_LOOKAHEAD_DAYS);
  const windows: Array<{ start: string; end: string }> = [];
  let cursor = from;
  while (cursor <= to) {
    const chunkEnd = addCalendarDays(cursor, CATALYST_FILL_CHUNK_DAYS - 1);
    const end = chunkEnd < to ? chunkEnd : to;
    windows.push({ start: cursor, end });
    cursor = addCalendarDays(end, 1);
  }
  return windows;
}
