import { z } from "zod";
import { fetchWithSizeLimit } from "@/lib/providers/rss/ssrf";
import { getNasdaqListings } from "@/lib/providers/nasdaq/listings";
import { chicagoDateString } from "@/lib/scheduling/chicago-schedule";
import { archiveReports } from "./archive";
import { combineReports, type Report, type EarningsLookup } from "./reports";
import { addCalendarDays, parseIsoDateOnly } from "./window";
import { looksLikeListedTicker, toCanonicalSymbol } from "./symbols";
import { mapEarningsSession, toNullableNumber } from "./parse";
import { atmStraddleMove } from "./implied-move";
import type { YahooOptionContract, EarningsImpliedMove } from "./types";

export async function nasdaq(path: string, ttl: number) {
  const response = await fetchWithSizeLimit(
    "https://api.nasdaq.com/api/" + path,
    {
      signal: AbortSignal.timeout(5000),
      fetchImpl: (url, init) =>
        ttl
          ? fetch(url, { ...init, next: { revalidate: ttl } })
          : fetch(url, { ...init, cache: "no-store" }),
    },
  );
  if (!response.ok) throw new Error("Nasdaq earnings unavailable");
  return (await response.json())?.data;
}

export function amount(value: unknown) {
  if (typeof value !== "string") return toNullableNumber(value);
  return toNullableNumber(
    value
      .trim()
      .replace(/[$,]/g, "")
      .replace(/^\((.+)\)$/, "-$1"),
  );
}

export function date(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value + " UTC");
  return Number.isFinite(ms)
    ? parseIsoDateOnly(new Date(ms).toISOString())
    : null;
}

const rows = z.array(z.record(z.string(), z.unknown())).nullish();
export function readNasdaqDay(day: string, data: unknown, today: string) {
  const payload = z.object({ asOf: z.string(), rows }).parse(data);
  if (date(payload.asOf) !== day)
    throw new Error("Nasdaq returned a different day");
  const events: Report[] = [];
  for (const row of payload.rows ?? []) {
    const ticker =
      typeof row.symbol === "string" ? toCanonicalSymbol(row.symbol) : null;
    if (!ticker || !looksLikeListedTicker(ticker)) continue;
    events.push({
      ticker,
      reportDate: day,
      companyName: typeof row.name === "string" ? row.name : null,
      session: mapEarningsSession(String(row.time).replace(/^time-/, "")),
      marketCap: amount(row.marketCap),
      epsEstimate: amount(row.epsForecast),
      epsActual: day <= today ? amount(row.eps) : null,
      fiscalPeriod:
        typeof row.fiscalQuarterEnding === "string"
          ? row.fiscalQuarterEnding.replace("/", " ")
          : null,
    });
  }
  return events;
}

export function parseOptionMove(
  data: unknown,
  from: string,
): EarningsImpliedMove | null {
  const payload = z
    .object({ lastTrade: z.string(), table: z.object({ rows }) })
    .parse(data);
  const spot = amount(payload.lastTrade.match(/\$([\d,.]+)/)?.[1]);
  if (!spot || spot <= 0) return null;
  let expiry: string | null = null;
  const calls: YahooOptionContract[] = [],
    puts: YahooOptionContract[] = [];
  for (const row of payload.table.rows ?? []) {
    if (row.expirygroup) {
      if (expiry) break;
      const day = date(row.expirygroup);
      if (day && day >= from) expiry = day;
      continue;
    }
    const strike = amount(row.strike);
    if (!expiry || !strike) continue;
    const contract = (side: string) => ({
      strike,
      bid: amount(row[side + "_Bid"]),
      ask: amount(row[side + "_Ask"]),
      last: null,
      impliedVolatility: null,
    });
    calls.push(contract("c"));
    puts.push(contract("p"));
  }
  const move = atmStraddleMove(spot, calls, puts);
  if (!move || !expiry || move.strike < spot * 0.9 || move.strike > spot * 1.1)
    return null;
  return { ...move, spot, expiry, source: "nasdaq_options" };
}

async function addMove(row: Report) {
  const from =
    row.session === "bmo" || row.session === "during"
      ? row.reportDate
      : addCalendarDays(row.reportDate, 1);
  const path =
    "quote/" +
    encodeURIComponent(row.ticker) +
    "/option-chain?assetclass=stocks&limit=50&money=at&fromdate=" +
    from +
    "&todate=" +
    addCalendarDays(from, 35);
  row.move = parseOptionMove(await nasdaq(path, 300), from);
}

export async function earningsWeek(
  start: string,
  today = chicagoDateString(new Date()),
) {
  const days = Array.from({ length: 5 }, (_, i) => addCalendarDays(start, i));
  const [listings, results] = await Promise.all([
    getNasdaqListings(),
    Promise.allSettled(
      days.map(async (day) =>
        readNasdaqDay(
          day,
          await nasdaq(
            "calendar/earnings?date=" + day,
            day === today ? 60 : day < today ? 86400 : 3600,
          ),
          today,
        ),
      ),
    ),
  ]);
  const all = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  const live = all.filter(({ ticker }) => listings.has(ticker));
  const saved = await archiveReports({ from: start, to: days[4] }, live);
  const reports = combineReports([...saved, ...live]).filter(({ ticker }) =>
    listings.has(ticker),
  );
  const candidates = reports
    .filter(
      (r) =>
        r.reportDate > today &&
        r.epsActual == null &&
        (r.marketCap ?? 0) >= 1e10,
    )
    .sort((a, b) => (b.marketCap ?? 0) - (a.marketCap ?? 0))
    .slice(0, 8);
  await Promise.allSettled(candidates.map(addMove));
  return {
    reports,
    otherReports: all.filter(
      ({ ticker, reportDate }) => reportDate >= today && !listings.has(ticker),
    ),
    partial: results.some((r) => r.status === "rejected"),
  };
}

export function readNasdaqHistory(
  ticker: string,
  name: string | null,
  raw: unknown,
  today: string,
) {
  const reports: Report[] = [];
  for (const row of rows.parse(raw) ?? []) {
    const reportDate = date(row.dateReported);
    const epsActual = amount(row.eps);
    if (!reportDate || reportDate > today || epsActual == null) continue;
    reports.push({
      ticker,
      companyName: name,
      reportDate,
      epsActual,
      epsEstimate: amount(row.consensusForecast),
      fiscalPeriod:
        typeof row.fiscalQtrEnd === "string" ? row.fiscalQtrEnd : null,
      marketCap: null,
      session: "unknown",
    });
  }
  return reports;
}

// Nasdaq quarterly statements report amounts in thousands. Match by fiscal
// month, not announcement date or position in the provider's array.
export function quarterlyRevenue(raw: unknown) {
  const result = new Map<string, number>();
  const parsed = z
    .object({
      headers: z.record(z.string(), z.string()),
      rows,
    })
    .safeParse(raw);
  if (!parsed.success || !/^Quarterly Ending/i.test(parsed.data.headers.value1))
    return result;
  const revenue = parsed.data.rows?.find((r) => r.value1 === "Total Revenue");
  if (!revenue) return result;
  for (const [key, label] of Object.entries(parsed.data.headers)) {
    if (key === "value1") continue;
    const end = date(label);
    const value = amount(revenue[key]);
    if (!end || value == null || !String(revenue[key]).includes("$")) continue;
    const period = new Date(end + "T12:00:00Z").toLocaleDateString("en-US", {
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    result.set(period, value * 1000);
  }
  return result;
}

export async function earningsForTicker(
  ticker: string,
  name: string | null,
): Promise<EarningsLookup> {
  const today = chicagoDateString(new Date());
  const symbol = encodeURIComponent(ticker);
  const [history, estimates, schedule, financials] = await Promise.all([
    nasdaq("company/" + symbol + "/earnings-surprise", 300).catch(() => null),
    nasdaq("analyst/" + symbol + "/earnings-forecast", 1800).catch(() => null),
    nasdaq("analyst/" + symbol + "/earnings-date", 1800).catch(() => null),
    nasdaq("company/" + symbol + "/financials?frequency=2", 3600).catch(
      () => null,
    ),
  ]);
  const past = readNasdaqHistory(
    ticker,
    name,
    history?.earningsSurpriseTable?.rows,
    today,
  );
  const revenue = quarterlyRevenue(financials?.incomeStatementTable);
  for (const report of past) {
    report.revenueActual = revenue.get(report.fiscalPeriod ?? "") ?? null;
  }
  const reports = await archiveReports({ ticker }, past);
  const next = rows
    .parse(estimates?.quarterlyForecast?.rows)
    ?.find(
      (r) =>
        typeof r.fiscalEnd === "string" &&
        !reports.some((p) => p.fiscalPeriod === r.fiscalEnd),
    );
  const when = date(String(schedule?.announcement).split(":").at(-1)?.trim());
  const upcomingDate =
    when &&
    when >= today &&
    !reports.some((r) => r.reportDate === when && r.epsActual != null)
      ? when
      : null;
  const forecast =
    next || upcomingDate
      ? {
          period: next ? String(next.fiscalEnd) : null,
          estimate: amount(next?.consensusEPSForecast),
          date: upcomingDate,
        }
      : null;
  if (forecast?.date && !reports.some((r) => r.reportDate === forecast.date)) {
    const row: Report = {
      ticker,
      companyName: name,
      reportDate: forecast.date,
      fiscalPeriod: forecast.period,
      epsEstimate: forecast.estimate,
      epsActual: null,
      marketCap: null,
      session: "unknown",
    };
    if (row.reportDate > today) await addMove(row).catch(() => {});
    reports.push(row);
  }
  return { ticker, name, reports, forecast };
}
