import { fromZonedTime } from "date-fns-tz";
import { parseIsoDateOnly } from "@/lib/market-data/earnings/window";
import { fetchWithSizeLimit } from "@/lib/providers/rss/ssrf";
import type { NormalizedCalendarEvent } from "@/lib/providers/types";
import { CHICAGO_TZ, NEW_YORK_TZ } from "@/lib/scheduling/chicago-schedule";

const BLS = "https://www.bls.gov/schedule/news_release/bls.ics";
const BEA = "https://www.bea.gov/news/schedule";
const CENSUS =
  "https://www.census.gov/economic-indicators/calendar-listview.html";
const FED = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm";
const BOC =
  "https://www.bankofcanada.ca/core-functions/monetary-policy/key-interest-rate/";
const BOE =
  "https://www.bankofengland.co.uk/monetary-policy/upcoming-mpc-dates";

function plainText(html: string) {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&#039;|&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function releaseTime(
  day: string,
  hour: string,
  minute: string,
  zone = NEW_YORK_TZ,
) {
  if (!parseIsoDateOnly(day) || Number(hour) > 23 || Number(minute) > 59)
    return null;
  const local = fromZonedTime(
    `${day}T${hour.padStart(2, "0")}:${minute}:00`,
    zone,
  );
  return Number.isFinite(local.getTime()) ? local.toISOString() : null;
}

function dateFor(year: string, monthAndDay: string) {
  const date = new Date(`${monthAndDay} ${year} 12:00:00 UTC`);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : "";
}

function officialEvent(
  providerName: string,
  url: string,
  title: string,
  scheduledAt: string | null,
  category: NormalizedCalendarEvent["category"] = "economic",
  country = "USD",
): NormalizedCalendarEvent[] {
  if (!scheduledAt || !title) return [];
  const retrieved = new Date().toISOString();
  return [
    {
      id: `${providerName}:${scheduledAt}:${title}`,
      title,
      country,
      category,
      scheduledAt,
      timeZone: CHICAGO_TZ,
      providerName,
      providerTimestamp: retrieved,
      retrievalTimestamp: retrieved,
      sourceQuality: "primary",
      coverageNotes:
        "Published release schedule. Dates and times are subject to change.",
      url,
    },
  ];
}

export function parseBlsSchedule(ics: string) {
  const unfolded = ics.replace(/\r?\n[ \t]/g, "");
  return [
    ...unfolded.matchAll(/BEGIN:VEVENT\r?\n([\s\S]*?)END:VEVENT/g),
  ].flatMap(([, entry]) => {
    const time = entry.match(
      /^DTSTART;TZID=(?:US-Eastern|America\/New_York):(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})\d{2}\r?$/m,
    );
    const title = entry
      .match(/^SUMMARY:(.+)\r?$/m)?.[1]
      ?.trim()
      .replace(/\\([,;\\])/g, "$1");
    if (!time || !title || /^STATUS:CANCELLED\r?$/m.test(entry)) return [];
    const [, year, month, day, hour, minute] = time;
    return officialEvent(
      "BLS",
      BLS,
      title,
      releaseTime(`${year}-${month}-${day}`, hour, minute),
    );
  });
}

export function parseBeaSchedule(html: string) {
  const parts = html.split(/Year\s+(20\d{2})\b/);
  const events: NormalizedCalendarEvent[] = [];
  for (let index = 1; index + 1 < parts.length; index += 2) {
    for (const [, row] of parts[index + 1].matchAll(
      /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi,
    )) {
      const date = row.match(/class="release-date"[^>]*>([^<]+)</)?.[1]?.trim();
      const time = row.match(/\b(\d{1,2}):(\d{2})\s*(AM|PM)\b/i);
      const title = plainText(
        row.match(
          /<td\b[^>]*class="release-title\b[^>]*>([\s\S]*?)<\/td>/i,
        )?.[1] ?? "",
      );
      if (!date || !time || !title) continue;
      const hour =
        (Number(time[1]) % 12) + (time[3].toUpperCase() === "PM" ? 12 : 0);
      events.push(
        ...officialEvent(
          "BEA",
          BEA,
          title,
          releaseTime(dateFor(parts[index], date), String(hour), time[2]),
        ),
      );
    }
  }
  return events;
}

export function parseCensusSchedule(html: string, url = CENSUS) {
  return [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].flatMap(
    ([, row]) => {
      const release = row.match(
        /^\s*<td\b[^>]*>([\s\S]*?)<\/td>\s*<td\b[^>]*sorttable_customkey="(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})"/i,
      );
      if (!release) return [];
      const [, title, year, month, day, hour, minute] = release;
      return officialEvent(
        "Census",
        url,
        plainText(title),
        releaseTime(`${year}-${month}-${day}`, hour, minute),
      );
    },
  );
}

export function parseFedSchedule(html: string) {
  const panels = html.split(/(20\d{2}) FOMC Meetings/);
  const events: NormalizedCalendarEvent[] = [];
  for (let index = 1; index + 1 < panels.length; index += 2) {
    const meetings = panels[index + 1].split(/<div class="row fomc-meeting\b/);
    for (const meeting of meetings.slice(1)) {
      const month = meeting.match(
        /class="fomc-meeting__month[^>]*><strong>([A-Za-z]+)<\/strong>/,
      )?.[1];
      const days = meeting.match(
        /class="fomc-meeting__date[^>]*>(\d{1,2})\s*[-–]\s*(\d{1,2})/,
      );
      if (
        !month ||
        !days ||
        /<p>Monetary Policy Strategy Meeting<\/p>/.test(meeting)
      )
        continue;
      const day = dateFor(panels[index], `${month} ${days[2]}`);
      // Regularly scheduled decisions are released at 2 p.m. Eastern.
      events.push(
        ...officialEvent(
          "Federal Reserve",
          FED,
          "FOMC policy decision",
          releaseTime(day, "14", "00"),
          "central_bank",
        ),
      );
    }
  }
  return events;
}

export function parseBankOfCanadaSchedule(html: string) {
  return [
    ...html.matchAll(
      /Schedule for (20\d{2})\s*<\/caption>([\s\S]*?)<\/table>/gi,
    ),
  ].flatMap(([, year, table]) =>
    [
      ...table.matchAll(/<td>([^<]+)<\/td>\s*<td>Interest rate announcement/gi),
    ].flatMap(([, date]) =>
      officialEvent(
        "Bank of Canada",
        BOC,
        "Bank of Canada rate decision",
        releaseTime(dateFor(year, plainText(date)), "09", "45"),
        "central_bank",
        "CAD",
      ),
    ),
  );
}

export function parseBankOfEnglandSchedule(html: string) {
  return [
    ...html.matchAll(
      /<h2>\s*(20\d{2}) (?:confirmed|provisional) dates\s*<\/h2>\s*<table[^>]*>([\s\S]*?)<\/table>/gi,
    ),
  ].flatMap(([, year, table]) =>
    [...table.matchAll(/<tr>\s*<td>([^<]+)<\/td>/gi)].flatMap(([, rawDate]) => {
      const date = plainText(rawDate).match(/^\w+ (\d{1,2}) ([A-Za-z]+)$/);
      if (!date) return [];
      return officialEvent(
        "Bank of England",
        BOE,
        "Bank of England rate decision and minutes",
        releaseTime(
          dateFor(year, `${date[2]} ${date[1]}`),
          "12",
          "00",
          "Europe/London",
        ),
        "central_bank",
        "GBP",
      );
    }),
  );
}

export async function fetchOfficialSchedule(url: string) {
  const response = await fetchWithSizeLimit(url, {
    fetchImpl: (input, init) =>
      fetch(input, { ...init, next: { revalidate: 3600 } }),
    signal: AbortSignal.timeout(7000),
  });
  if (!response.ok)
    throw new Error(
      `Official release calendar returned HTTP ${response.status}`,
    );
  return response.text();
}

export async function loadCensusSchedule(years: string[]) {
  const html = await fetchOfficialSchedule(CENSUS);
  const archives = years.filter((year) =>
    html.includes(`/economic-indicators/calendar-listview-${year}.html`),
  );
  const prior = await Promise.all(
    archives.map(async (year) => {
      const url = CENSUS.replace(".html", `-${year}.html`);
      return parseCensusSchedule(await fetchOfficialSchedule(url), url);
    }),
  );
  return [...parseCensusSchedule(html), ...prior.flat()];
}

export function officialCatalystSchedules(years: string[]) {
  return [
    fetchOfficialSchedule(BLS).then(parseBlsSchedule),
    fetchOfficialSchedule(BEA).then(parseBeaSchedule),
    fetchOfficialSchedule(FED).then(parseFedSchedule),
    fetchOfficialSchedule(BOC).then(parseBankOfCanadaSchedule),
    fetchOfficialSchedule(BOE).then(parseBankOfEnglandSchedule),
    loadCensusSchedule(years),
  ];
}
