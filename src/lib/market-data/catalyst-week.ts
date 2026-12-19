import { fillCurrentActuals } from "@/lib/market-data/current-release-actuals";
import {
  chicagoEventDay,
  mergeCatalystWeekEvents,
} from "@/lib/market-data/catalyst-calendar";
import { loadStoredCatalystEvents } from "@/lib/market-data/catalyst-store";
import { addCalendarDays } from "@/lib/market-data/earnings/window";
import { officialCatalystSchedules } from "@/lib/market-data/official-catalysts";
import { fetchFinnhubEconomicCalendar } from "@/lib/providers/finnhub/calendar";
import { fetchNasdaqDay } from "@/lib/providers/nasdaq/calendar";
import {
  fetchForexFactorySiteWeek,
  toForexFactoryWeekSlug,
} from "@/lib/providers/forex-factory/site-calendar";
import type { NormalizedCalendarEvent } from "@/lib/providers/types";

const HOUR = 60 * 60_000;
let forexRetryAt = 0;
let finnhubRetryAt = 0;

async function forexWeek(week: string) {
  if (Date.now() < forexRetryAt)
    throw new Error("Forex Factory calendar temporarily unavailable");
  try {
    return await fetchForexFactorySiteWeek({
      week: toForexFactoryWeekSlug(week),
      signal: AbortSignal.timeout(6000),
      fetchImpl: (input, init) =>
        fetch(input, { ...init, next: { revalidate: 3600 } }),
    });
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 403 || status === 429) forexRetryAt = Date.now() + HOUR;
    throw error;
  }
}

async function finnhubWeek(apiKey: string, start: string, end: string) {
  if (Date.now() < finnhubRetryAt)
    throw new Error("Finnhub calendar temporarily unavailable");
  try {
    return await fetchFinnhubEconomicCalendar({
      apiKey,
      range: { start, end: addCalendarDays(end, 1) },
      fetchImpl: (input, init) =>
        fetch(input, { ...init, next: { revalidate: 3600 } }),
    });
  } catch (error) {
    finnhubRetryAt = Date.now() + HOUR;
    throw error;
  }
}

export async function loadCatalystWeek(week: string, apiKey?: string) {
  const end = addCalendarDays(week, 6);
  // A failed day must not discard the rest of the week's releases.
  const prints = Promise.allSettled(
    Array.from({ length: 7 }, (_, i) =>
      fetchNasdaqDay(addCalendarDays(week, i)).then((events) =>
        fillCurrentActuals(events),
      ),
    ),
  );
  const [vendor, stored, finnhub, ...official] = await Promise.allSettled([
    forexWeek(week),
    loadStoredCatalystEvents(new Date(), { start: week, end }),
    apiKey ? finnhubWeek(apiKey, week, end) : Promise.resolve([]),
    ...officialCatalystSchedules([
      ...new Set([week.slice(0, 4), end.slice(0, 4)]),
    ]),
  ]);
  function withinWeek(result: PromiseSettledResult<NormalizedCalendarEvent[]>) {
    return result.status === "fulfilled"
      ? result.value.filter((event) => {
          const day = chicagoEventDay(event);
          return day >= week && day <= end;
        })
      : [];
  }
  const days = await prints;
  return {
    prints: days.flatMap(withinWeek),
    events: mergeCatalystWeekEvents(
      [...withinWeek(vendor), ...withinWeek(finnhub), ...withinWeek(stored)],
      official.flatMap(withinWeek),
    ),
    partial: [vendor, stored, finnhub, ...official, ...days].some(
      (result) => result.status === "rejected",
    ),
  };
}
