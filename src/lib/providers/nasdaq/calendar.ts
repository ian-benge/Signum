import { z } from "zod";
import { calendarPrint } from "@/lib/market-data/catalyst-prints";
import { addCalendarDays } from "@/lib/market-data/earnings/window";
import { fetchWithSizeLimit } from "@/lib/providers/rss/ssrf";
import type { NormalizedCalendarEvent } from "@/lib/providers/types";
import {
  CHICAGO_TZ,
  chicagoDateString,
} from "@/lib/scheduling/chicago-schedule";

const markets: Record<string, string> = {
  "United States": "USD",
  "Euro Zone": "EUR",
  "United Kingdom": "GBP",
  Japan: "JPY",
  Canada: "CAD",
  Australia: "AUD",
  Switzerland: "CHF",
  "New Zealand": "NZD",
  China: "CNY",
};

const rowSchema = z.object({
  gmt: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  country: z.string(),
  eventName: z.string().trim().min(1),
  actual: z.string().nullish(),
  consensus: z.string().nullish(),
  previous: z.string().nullish(),
});

const responseSchema = z.object({
  data: z.object({ rows: z.array(z.unknown()).nullable() }),
});

export function parseNasdaqDay(
  day: string,
  payload: unknown,
  now = new Date(),
) {
  const rows = responseSchema.parse(payload).data.rows ?? [];
  const events: NormalizedCalendarEvent[] = [];
  for (const [index, raw] of rows.entries()) {
    const parsed = rowSchema.safeParse(raw);
    if (!parsed.success) continue;
    const row = parsed.data;
    const country = markets[row.country];
    if (!country) continue;
    // Despite the "gmt" label the feed uses fixed EST. US 08:30 ET releases
    // are 07:30 in the summer and 08:30 in the winter in this field.
    const time = new Date(`${day}T${row.gmt}:00-05:00`);
    const actual = time <= now ? calendarPrint(row.actual)?.text : undefined;
    const consensus = calendarPrint(row.consensus)?.text;
    const previous = calendarPrint(row.previous)?.text;
    if (!actual && !consensus && !previous) continue;
    const title = row.eventName;
    events.push({
      id: `nasdaq:${day}:${index}:${title}`,
      title,
      country,
      actual,
      consensus,
      previous,
      scheduledAt: time.toISOString(),
      category: /\b(?:fed interest rate|interest rate decision)\b/i.test(title)
        ? "central_bank"
        : "economic",
      timeZone: CHICAGO_TZ,
      providerName: "Nasdaq",
      providerTimestamp: now.toISOString(),
      retrievalTimestamp: now.toISOString(),
      sourceQuality: "secondary",
      url: "https://www.nasdaq.com/market-activity/economic-calendar",
    });
  }
  return events;
}

export async function fetchNasdaqDay(day: string) {
  // The date-only query is an exclusive upper boundary. E.g. 2026-12-18
  // returns Thursday Dec 17's claims report, not Friday's releases.
  const until = addCalendarDays(day, 1);
  const today = chicagoDateString(new Date());
  const revalidate = day < today ? 86400 : 3600;
  const response = await fetchWithSizeLimit(
    `https://api.nasdaq.com/api/calendar/economicevents?date=${until}`,
    {
      signal: AbortSignal.timeout(6000),
      fetchImpl: (input, init) =>
        day === today
          ? fetch(input, { ...init, cache: "no-store" })
          : fetch(input, { ...init, next: { revalidate } }),
    },
  );
  if (!response.ok)
    throw new Error(`Nasdaq calendar returned HTTP ${response.status}`);
  return parseNasdaqDay(day, await response.json());
}
