import { fromZonedTime } from "date-fns-tz";
import { fetchWithSizeLimit } from "@/lib/providers/rss/ssrf";
import { NEW_YORK_TZ } from "@/lib/scheduling/chicago-schedule";
import { archiveReports } from "./archive";
import { amount, date, nasdaq, readNasdaqDay } from "./nasdaq";
import type { Report } from "./reports";
import type { EarningsSession } from "./types";
import {
  priceReturn,
  reactionWindow,
  type EarningsReaction,
} from "./reaction-window";

export function announcementTimes(html: string, ticker: string) {
  const result = new Map<string, EarningsSession>();
  if (html.match(/<title>\s*(\S+)/i)?.[1]?.toUpperCase() !== ticker)
    return result;
  const text = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>|&nbsp;/gi, " ")
    .replace(/\s+/g, " ");
  for (const match of text.matchAll(
    /\b([A-Z][a-z]+\.? \d{1,2}, \d{4}) (AC|BO)\b/g,
  )) {
    const day = date(match[1].replace(".", ""));
    if (day) result.set(day, match[2] === "AC" ? "amc" : "bmo");
  }
  return result;
}

async function fetchTiming(symbol: string) {
  const response = await fetchWithSizeLimit(
    "https://www.optionslam.com/earnings/stocks/" + encodeURIComponent(symbol),
    {
      signal: AbortSignal.timeout(4500),
      fetchImpl: (url, init) =>
        fetch(url, { ...init, next: { revalidate: 21600 } }),
    },
  );
  if (!response.ok) throw new Error("Earnings timing unavailable");
  return announcementTimes(await response.text(), symbol);
}

type Window = NonNullable<ReturnType<typeof reactionWindow>>;
type Quote = {
  lastSalePrice?: string;
  netChange?: string;
  lastTradeTimestamp?: string;
  isRealTime?: boolean;
};

export function liveReturn(quote: Quote, window: Window, now: number) {
  if (now < window.open || now >= window.close) return null;
  const stamp = quote.lastTradeTimestamp?.match(
    /^(.+?, \d{4}) (\d{1,2}):(\d{2}) (AM|PM) (?:ET|EDT|EST)$/,
  );
  if (!stamp || date(stamp[1]) !== window.date) return null;
  const hour = (Number(stamp[2]) % 12) + (stamp[4] === "PM" ? 12 : 0);
  const time = fromZonedTime(
    window.date + "T" + String(hour).padStart(2, "0") + ":" + stamp[3] + ":00",
    NEW_YORK_TZ,
  );
  if (
    !Number.isFinite(time.getTime()) ||
    time.getTime() < window.open ||
    time.getTime() > now
  )
    return null;
  const last = amount(quote.lastSalePrice),
    change = amount(quote.netChange);
  if (last == null || change == null) return null;
  // Regular-session net change is measured from the prior official close.
  const percent = priceReturn(last - change, last);
  if (percent == null) return null;
  const state =
    quote.isRealTime && now - time.getTime() < 120000
      ? ("live" as const)
      : ("delayed" as const);
  return { percent, state, asOf: time.toISOString() };
}

async function historicalCloses(
  symbol: string,
  from: string,
  to: string,
  recent: boolean,
) {
  const data = await nasdaq(
    "quote/" +
      symbol +
      "/historical?assetclass=stocks&fromdate=" +
      from +
      "&todate=" +
      to +
      "&limit=2000",
    recent ? 0 : 86400,
  );
  const closes = new Map<string, number>();
  for (const row of data?.tradesTable?.rows ?? []) {
    const day = date(row.date),
      close = amount(row.close);
    if (day && close != null) closes.set(day, close);
  }
  return closes;
}

export type ReactionRequest = { reportDate: string; session: EarningsSession };
export async function earningsReactions(
  ticker: string,
  requests: ReactionRequest[],
  now = Date.now(),
) {
  const saved = await archiveReports({ ticker }, []);
  const results: Record<string, EarningsReaction> = {};
  const byDate = new Map(saved.map((r) => [r.reportDate, r]));
  const needsTime = requests.some(
    (r) =>
      !byDate.get(r.reportDate)?.reaction &&
      (byDate.get(r.reportDate)?.session ?? "unknown") === "unknown",
  );
  const times = needsTime
    ? await fetchTiming(ticker).catch(() => new Map<string, EarningsSession>())
    : new Map<string, EarningsSession>();
  const pending = [];
  for (const { reportDate, session: hint } of requests) {
    const record = byDate.get(reportDate);
    if (record?.reaction?.state === "closed") {
      results[reportDate] = record.reaction;
      continue;
    }
    const known =
      record?.session && record.session !== "unknown"
        ? record.session
        : times.get(reportDate);
    const session = known ?? hint;
    const window = reactionWindow(reportDate, session);
    if (window && now >= window.open)
      pending.push({ reportDate, window, record, session, known });
  }
  const symbol = encodeURIComponent(ticker);
  const live = pending.filter((p) => now < p.window.close);
  const past = pending.filter((p) => now >= p.window.close);
  const from = past.map((p) => p.window.baseline).sort()[0];
  const to = past
    .map((p) => p.window.date)
    .sort()
    .at(-1);
  const [info, closes] = await Promise.all([
    live.length
      ? nasdaq("quote/" + symbol + "/info?assetclass=stocks", 0).catch(
          () => null,
        )
      : null,
    from && to
      ? historicalCloses(
          symbol,
          from,
          to,
          past.some((p) => now - p.window.close < 86400000),
        ).catch(() => new Map<string, number>())
      : new Map<string, number>(),
  ]);
  if (info?.marketStatus === "U.S. Trading Session" && info.primaryData) {
    for (const { window, reportDate, session } of live) {
      const mark = liveReturn(info.primaryData, window, now);
      if (mark) results[reportDate] = { date: window.date, session, ...mark };
    }
  }
  const changes: Report[] = [];
  for (const { window, record, reportDate, session, known } of past) {
    const percent = priceReturn(
      closes.get(window.baseline),
      closes.get(window.date),
    );
    if (percent == null) continue;
    const reaction: EarningsReaction = {
      date: window.date,
      session,
      state: "closed",
      percent,
    };
    results[reportDate] = reaction;
    // Only server-confirmed timing and a published daily close can enter the archive.
    if (record && known) changes.push({ ...record, session, reaction });
    else if (!record && known) {
      // The day feed can publish earnings timing before the EPS field arrives.
      // Confirm the ticker on that date before saving a first observation.
      const report = await nasdaq("calendar/earnings?date=" + reportDate, 300)
        .then((data) =>
          readNasdaqDay(reportDate, data, window.date).find(
            (row) => row.ticker === ticker,
          ),
        )
        .catch(() => undefined);
      if (report) changes.push({ ...report, session, reaction });
    }
  }
  if (changes.length) await archiveReports({ ticker }, changes);
  return results;
}
