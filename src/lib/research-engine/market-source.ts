import { createHash } from "node:crypto";
import type { Env } from "@/lib/env";
import { assertSurfaceAllowed, licenseConfigFromEnv } from "@/lib/market-data/licensing";
import { rotationSchedule } from "@/lib/market-data/rotation";
import { createMarketDataRouter, type MarketDataRouter } from "@/lib/market-data/router";
import { EntitlementError, type NormalizedBarBatch } from "@/lib/market-data/schemas";
import { getUsageStore } from "@/lib/market-data/usage";
import { nyWallClock, scannerSessionBounds } from "@/lib/scanner/session";
import { Deadline, timed } from "./budget";

export type MarketRead = {
  symbol: string;
  interval: "1d" | "5m";
  requestedAt: string;
  receivedAt: string;
  adjustment: "split" | "unknown";
  batch: NormalizedBarBatch | null;
  failure?: "provider_error" | "timeout" | "unavailable";
};

const timeoutMs = 20_000;
export const massiveOvernightStart = "2026-12-07";

// Stocks Basic REST releases a trade date at 20:15 ET. Resolve the date
// independently of the response, so a missing day can never move the target.
// https://massive.com/knowledge-base/article/on-the-free-basic-plan-when-can-i-pull-the-previous-trading-days-data
export function massiveEodDate(at: Date) {
  const noon = Date.parse(scannerSessionBounds(at).sessionDate + "T17:00:00Z");
  for (let i = 0; i < 7; i++) {
    const date = new Date(noon - i * 86_400_000);
    const bounds = scannerSessionBounds(date);
    if (bounds.sessionDate < "2024-01-01" || bounds.sessionDate > "2027-12-31") break;
    if (bounds.isTradingDay && nyWallClock(date, "2015") <= at) return bounds.sessionDate;
  }
  return null;
}

// The dashboard adapter defaults to full_market/realtime. Neither field is
// proof of the subscription. This research path requests only released EOD.
function massiveDaily(batch: NormalizedBarBatch): NormalizedBarBatch {
  if (
    !["full_market", "delayed_15m", "eod"].includes(batch.feedCoverage) ||
    !["realtime", "delayed_15m", "eod"].includes(batch.latencyClass) ||
    batch.bars.some(
      (row) =>
        row.providerName !== batch.providerName ||
        row.feedCoverage !== batch.feedCoverage ||
        row.latencyClass !== batch.latencyClass ||
        row.interval !== "1d",
    )
  ) {
    throw new Error("Inconsistent Massive daily series");
  }
  const eod = { feedCoverage: "eod", latencyClass: "eod" } as const;
  return {
    ...batch,
    ...eod,
    bars: batch.bars.map((row) => ({ ...row, ...eod })),
  };
}

// Bind permissions to the credentials used for this particular router
// read. An injected reader or a copy of a response has no account binding.
const accounts = new WeakMap<MarketRead, string>();
export function sourceAccount(read: MarketRead) {
  return accounts.get(read);
}

export function credentialFingerprint(provider: string, key: string) {
  return createHash("sha256")
    .update(provider + "\0" + key)
    .digest("hex");
}
const providerByOrigin = new Map([
  ["https://data.alpaca.markets", "alpaca"],
  ["https://api.massive.com", "massive"],
  ["https://finnhub.io", "finnhub"],
]);

// Reserve synchronously across concurrent reads. Charge the usage store on
// completion, since recording a request there also resets its failure streak.
const inFlight = new Map<string, number>();
function reserve(provider: string) {
  const { circuit, limits, windows } = getUsageStore().getSnapshot(provider);
  const pending = inFlight.get(provider) ?? 0;
  if (
    circuit.open ||
    windows.minute.requests + pending >=
      Math.min(limits.requestsPerMinute, provider === "massive" ? 5 : Infinity) ||
    windows.hour.requests + pending >= limits.requestsPerHour ||
    windows.day.requests + pending >= limits.requestsPerDay ||
    windows.minute.symbols + pending >= (limits.symbolsPerMinute ?? Infinity) ||
    windows.minute.records >= (limits.recordsPerMinute ?? Infinity)
  ) {
    throw new EntitlementError("plan_limit", "Market data capacity unavailable");
  }
  inFlight.set(provider, pending + 1);
  return provider;
}

// Only the configured, read-only Signum router participates. The dashboard's
// tape can include incomplete bars and overlays with display-only permissions.
export function createMarketSource(
  settings: Env,
  router?: Pick<MarketDataRouter, "fetchBars"> | null,
  now: () => Date = () => new Date(),
) {
  const env = { ...settings };
  assertSurfaceAllowed(licenseConfigFromEnv(env), "server_calculations");
  const primary = env.MARKET_DATA_PRIMARY;
  const fallback = env.MARKET_DATA_FALLBACK;
  const enabled =
    env.NODE_ENV !== "production" &&
    !env.DEMO_MODE &&
    primary !== "mock" &&
    (primary !== "alpaca" ||
      /^https:\/\/data\.alpaca\.markets\/?$/.test(env.ALPACA_DATA_BASE_URL)) &&
    ((primary !== "massive" && fallback !== "massive") ||
      /^https:\/\/api\.massive\.com\/?$/.test(env.MASSIVE_API_BASE_URL));

  return async (symbol: string): Promise<MarketRead[]> => {
    if (typeof symbol !== "string" || !/^[A-Z]{1,8}$/.test(symbol)) {
      throw new Error("Invalid market symbol.");
    }
    const at = now();
    const requestedAt = at.toISOString();
    const { open, close } = rotationSchedule(at);
    const regular = primary !== "massive" && at.getTime() >= open && at.getTime() < close;
    const eodDate = primary === "massive" || fallback === "massive" ? massiveEodDate(at) : null;
    const usage = getUsageStore();
    const routing =
      fallback !== "none" && usage.isCircuitOpen(fallback)
        ? { ...env, MARKET_DATA_FALLBACK: "none" as const }
        : env;
    const deadline = Date.now() + timeoutMs;

    async function read(symbol: string, interval: MarketRead["interval"]): Promise<MarketRead> {
      const request = { symbol, interval, requestedAt };
      let pending: string | undefined;
      function complete(error: boolean, records = 0) {
        if (!pending) return;
        inFlight.set(pending, inFlight.get(pending)! - 1);
        usage.record({
          providerKey: pending,
          requests: 1,
          symbols: 1,
          records,
          error,
        });
        pending = undefined;
      }
      function failed(failure: NonNullable<MarketRead["failure"]>): MarketRead {
        return {
          ...request,
          receivedAt: now().toISOString(),
          adjustment: "unknown",
          batch: null,
          failure,
        };
      }
      if (!enabled || router === null || usage.isCircuitOpen(primary)) return failed("unavailable");
      const daily = interval === "1d";
      if (primary === "massive" && !eodDate) return failed("unavailable");
      try {
        const responseBatch = await timed(deadline, timeoutMs, async (signal) => {
          // An injected reader exposes a single logical call, without HTTP attempts.
          if (router) pending = reserve(primary);
          // Give each read its own cancellation scope, including retries and fallback.
          const source =
            router ??
            createMarketDataRouter(routing, undefined, async (input, init) => {
              signal.throwIfAborted();
              // Bar reads are single-page. A retry or fallback means the previous
              // attempt failed, including when the adapter rejected a 200 payload.
              complete(true);
              const url = new URL(input instanceof Request ? input.url : input);
              const provider = providerByOrigin.get(url.origin);
              if (!provider) throw new EntitlementError("unauthorized_feed", "Unknown data host");
              // The router passes the same window to both providers. Only
              // the Massive fallback needs the narrower EOD boundary here.
              if (provider === "massive" && primary !== "massive") {
                if (!daily || !eodDate || !url.pathname.endsWith("/" + requestedAt.slice(0, 10)))
                  throw new EntitlementError("feature_unavailable", "Missing EOD window");
                url.pathname = url.pathname.slice(0, -10) + eodDate;
                input = url.toString();
              }
              pending = reserve(provider);
              const response = await fetch(input, {
                ...init,
                signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
                redirect: "error",
                cache: "no-store",
              });
              // Provider Retry-After sleeps cannot be cancelled. Stop this provider
              // on throttling and let the router use its configured fallback.
              if (response.status === 429) {
                await response.body?.cancel();
                throw new EntitlementError("plan_limit", "Market data rate limited");
              }
              return response;
            });
          if (!source) return null;
          return source.fetchBars({
            symbol,
            interval,
            surface: "server_calculations",
            adjusted: true,
            regularOnly: true,
            start: new Date(daily ? at.getTime() - 65 * 86_400_000 : open).toISOString(),
            end: primary === "massive" ? eodDate + "T17:00:00.000Z" : requestedAt,
            // Massive counts base minutes for a date-wide intraday query.
            limit: daily ? 100 : 1_440,
          });
        });
        if (!responseBatch) {
          complete(true);
          return failed("unavailable");
        }
        // Adapters can stamp retrievalTimestamp before HTTP. Sample actual receipt here.
        const receivedAt = now().toISOString();
        const batch =
          responseBatch.providerName === "massive" ? massiveDaily(responseBatch) : responseBatch;
        const provider = batch.providerName;
        complete(false, batch.bars.length);
        const result: MarketRead = {
          ...request,
          receivedAt,
          adjustment:
            provider === "alpaca" || (provider === "massive" && batch.adjusted === true)
              ? "split"
              : "unknown",
          // The router promotes a configured fallback when the primary key is absent.
          batch:
            provider !== primary && provider === fallback
              ? { ...batch, usedFallback: true }
              : batch,
        };
        const key =
          provider === "alpaca"
            ? env.ALPACA_DATA_KEY_ID
            : provider === "massive"
              ? env.MASSIVE_API_KEY
              : undefined;
        if (!router && key) {
          // A custom source cannot attach a different row to a genuine read.
          for (const row of batch.bars) {
            Object.freeze(row.permittedSurfaces);
            Object.freeze(row);
          }
          Object.freeze(batch.permittedSurfaces);
          Object.freeze(batch.bars);
          Object.freeze(result.batch);
          Object.freeze(result);
          accounts.set(result, credentialFingerprint(provider, key));
        }
        return result;
      } catch (error) {
        if (!pending && error instanceof EntitlementError) return failed("unavailable");
        complete(true);
        return failed(error instanceof Deadline ? "timeout" : "provider_error");
      }
    }

    return Promise.all(
      [...new Set([symbol, "SPY"])].flatMap((ticker) =>
        regular ? [read(ticker, "1d"), read(ticker, "5m")] : [read(ticker, "1d")],
      ),
    );
  };
}
