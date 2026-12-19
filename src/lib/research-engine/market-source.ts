import type { Env } from "@/lib/env";
import { assertSurfaceAllowed, licenseConfigFromEnv } from "@/lib/market-data/licensing";
import { rotationSchedule } from "@/lib/market-data/rotation";
import { createMarketDataRouter, type MarketDataRouter } from "@/lib/market-data/router";
import { EntitlementError, type NormalizedBarBatch } from "@/lib/market-data/schemas";
import { getUsageStore } from "@/lib/market-data/usage";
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
    windows.minute.requests + pending >= limits.requestsPerMinute ||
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
    const regular = at.getTime() >= open && at.getTime() < close;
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
        usage.record({ providerKey: pending, requests: 1, symbols: 1, records, error });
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
      try {
        const batch = await timed(deadline, timeoutMs, async (signal) => {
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
            end: requestedAt,
            // Massive counts base minutes for a date-wide intraday query.
            limit: daily ? 100 : 1_440,
          });
        });
        if (!batch) {
          complete(true);
          return failed("unavailable");
        }
        // Adapters can stamp retrievalTimestamp before HTTP. Sample actual receipt here.
        const receivedAt = now().toISOString();
        const provider = batch.providerName;
        complete(false, batch.bars.length);
        return {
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
