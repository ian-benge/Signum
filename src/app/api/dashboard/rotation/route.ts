import {
  fixturesEnabled,
  handleRouteError,
  jsonError,
  jsonOk,
} from "@/lib/api/http";
import { requirePermission } from "@/lib/auth/authorize";
import { getEnv } from "@/lib/env";
import {
  assertSurfaceAllowed,
  licenseConfigFromEnv,
} from "@/lib/market-data/licensing";
import { EntitlementError } from "@/lib/market-data/schemas";
import {
  buildRotation,
  rotationSectors,
  rotationBaskets,
  rotationSchedule,
} from "@/lib/market-data/rotation";
import { parseYahooChartBars } from "@/lib/market-data/earnings/yahoo";
import { mapYahooChunks } from "@/lib/market-data/earnings/yahoo-batch";
import { toYahooSymbol } from "@/lib/market-data/earnings/symbols";
import { listStoredSectors } from "@/lib/watchlists/store";
import { chicagoDateString } from "@/lib/scheduling/chicago-schedule";

async function bars(
  ticker: string,
  start: number,
  end: number,
  signal: AbortSignal,
  interval: "5m" | "1d" = "5m",
) {
  const symbol = toYahooSymbol(ticker);
  const url =
    "https://query1.finance.yahoo.com/v8/finance/chart/" +
    encodeURIComponent(symbol) +
    "?period1=" +
    start +
    "&period2=" +
    end +
    "&interval=" +
    interval +
    "&includePrePost=false";
  const response = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    next: { revalidate: interval === "1d" ? 3600 : 60 },
  });
  if (!response.ok) throw new Error("Rotation bars unavailable");
  const payload = await response.json();
  if (payload?.chart?.result?.[0]?.meta?.symbol !== symbol) return [];
  return parseYahooChartBars(payload);
}

export async function GET(request: Request) {
  try {
    const user = await requirePermission("viewDashboard");
    assertSurfaceAllowed(licenseConfigFromEnv(getEnv()), "dashboard_display");
    if (fixturesEnabled() || user.isDemo) return jsonOk(null);
    const params = new URL(request.url).searchParams;
    const themes = params.get("scope") === "themes";
    const extended = params.get("extended") === "1";
    const coverage = themes ? await listStoredSectors(user) : null;
    if (coverage?.persistence === "unavailable")
      return jsonError("Theme coverage unavailable", 503);
    const baskets = rotationBaskets(coverage?.sectors ?? []);
    const symbols = new Set([
      "SPY",
      ...(themes ? baskets.flatMap((b) => b.symbols) : rotationSectors),
    ]);
    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(15000),
    ]);
    const now = new Date();
    const { open, weekOpen, monthOpen, yearOpen, sixMonthOpen } =
      rotationSchedule(now);
    const start = Math.min(weekOpen, monthOpen) / 1000;
    const dailyStart = Math.min(yearOpen, sixMonthOpen) / 1000;
    // A new cache key for each completed bar prevents a stale member history
    // from being paired with a newly refreshed benchmark.
    const end = Math.floor(now.getTime() / 300000) * 300;
    const { values } = await mapYahooChunks({
      chunks: [...symbols].map((ticker) => [ticker]),
      concurrency: 12,
      maxAttempts: 1,
      load: async ([ticker]) => {
        signal.throwIfAborted();
        const [intraday, daily] = await Promise.all([
          bars(ticker, start, end, signal),
          extended
            ? bars(ticker, dailyStart, open / 1000, signal, "1d").catch(
                () => [],
              )
            : [],
        ]);
        return {
          ok: true,
          value: { ticker, intraday, daily },
        };
      },
    });
    const series = Object.fromEntries(
      values.map(({ ticker, intraday }) => [ticker, intraday]),
    );
    if (!series.SPY?.length)
      return jsonError("Benchmark bars unavailable", 503);
    const dailyOpens = extended
      ? Object.fromEntries(
          values.map(({ ticker, daily }) => [
            ticker,
            Object.fromEntries(
              daily
                .filter((bar) => bar.open > 0)
                .map((bar) => [
                  chicagoDateString(new Date(bar.barStart)),
                  bar.open,
                ]),
            ),
          ]),
        )
      : undefined;
    return jsonOk(buildRotation(series, now, baskets, dailyOpens), {
      headers: { "Cache-Control": "private, max-age=30" },
    });
  } catch (error) {
    if (error instanceof EntitlementError) return jsonError(error.message, 403);
    return handleRouteError(error);
  }
}
