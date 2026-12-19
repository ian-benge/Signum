import { fetchWithSizeLimit } from "@/lib/providers/rss/ssrf";
import type { NormalizedCalendarEvent } from "@/lib/providers/types";
import { chicagoDateString } from "@/lib/scheduling/chicago-schedule";

function plainText(html: string) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>|&nbsp;/gi, " ")
    .replace(/\s+/g, " ");
}

function dateKey(date: string) {
  const time = Date.parse(date + " UTC");
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : "";
}

function inflation(text: string, horizon: RegExp) {
  const sentence = text.match(horizon)?.[1];
  return sentence?.match(/\b(?:to|at|of)\s+(\d+(?:\.\d+)?%)/i)?.[1];
}

export function michiganActuals(
  html: string,
  day: string,
): Record<string, string | undefined> {
  const text = plainText(html);
  const period = text.match(/(?:Final|Preliminary) Results for (\w+) (\d{4})/i);
  const next = text.match(/Next data release:\s*\w+,\s*(\w+ \d+, \d{4})/i);
  // The preliminary and final surveys share a month. Reject the prior
  // survey while the page still lists today's release as upcoming.
  if (
    !period ||
    dateKey(period[1] + " 1, " + period[2]).slice(0, 7) !== day.slice(0, 7) ||
    !next ||
    dateKey(next[1]) <= day
  )
    return {};
  return {
    "Michigan Consumer Sentiment": text.match(
      /Index of Consumer Sentiment (\d+(?:\.\d+)?)/i,
    )?.[1],
    "Michigan Current Conditions": text.match(
      /Current Economic Conditions (\d+(?:\.\d+)?)/i,
    )?.[1],
    "Michigan Consumer Expectations": text.match(
      /Index of Consumer Expectations (\d+(?:\.\d+)?)/i,
    )?.[1],
    "Michigan 1-Year Inflation Expectations": inflation(
      text,
      /Year-ahead inflation expectations (.{1,160}?)(?:\. |$)/i,
    ),
    "Michigan 5-Year Inflation Expectations": inflation(
      text,
      /Long-run inflation expectations (.{1,160}?)(?:\. |$)/i,
    ),
  };
}

export function leadingActuals(
  html: string,
  day: string,
): Record<string, string | undefined> {
  const text = plainText(html);
  const updated = text.match(
    /Latest Press Release Updated:\s*\w+,\s*(\w+ \d+, \d{4})/i,
  );
  if (!updated || dateKey(updated[1]) !== day) return {};
  const change = text.match(
    /Leading Economic Index(?:&reg;|®)? \(LEI\) for the US (declined|fell|decreased|rose|increased|grew) (?:by )?(\d+(?:\.\d+)?%)/i,
  );
  if (!change) return {};
  const negative = /declined|fell|decreased/i.test(change[1]);
  return { "US Leading Index": (negative ? "-" : "") + change[2] };
}

const sources = [
  {
    name: "University of Michigan",
    url: "https://www.sca.isr.umich.edu/",
    matches: /^Michigan /,
    parse: michiganActuals,
  },
  {
    name: "The Conference Board",
    url: "https://www.conference-board.org/topics/us-leading-indicators",
    matches: /^US Leading Index$/,
    parse: leadingActuals,
  },
];

export async function fillCurrentActuals(
  events: NormalizedCalendarEvent[],
  now = new Date(),
) {
  const day = chicagoDateString(now);
  const pending = events.filter(
    (event) =>
      event.country === "USD" &&
      event.actual == null &&
      Date.parse(event.scheduledAt) <= now.getTime() &&
      chicagoDateString(new Date(event.scheduledAt)) === day,
  );
  const updates = new Map<string, NormalizedCalendarEvent>();
  // A publisher outage should leave the calendar estimates intact.
  await Promise.allSettled(
    sources.map(async (source) => {
      const rows = pending.filter((event) => source.matches.test(event.title));
      if (!rows.length) return;
      const response = await fetchWithSizeLimit(source.url, {
        cache: "no-store",
        signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) return;
      const values = source.parse(await response.text(), day);
      for (const row of rows) {
        const actual = values[row.title];
        if (actual)
          updates.set(row.id, {
            ...row,
            actual,
            url: source.url,
            providerName: row.providerName + " · " + source.name,
          });
      }
    }),
  );
  return events.map((event) => updates.get(event.id) ?? event);
}
