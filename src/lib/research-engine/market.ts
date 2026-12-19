import { createHash } from "node:crypto";
import { z } from "zod";
import type { Env } from "../env";
import { assertSurfaceAllowed, licenseConfigFromEnv } from "../market-data/licensing";
import {
  NormalizedBarBatchSchema,
  type ExtendedMarketSession,
  type FeedCoverage,
  type LatencyClass,
} from "../market-data/schemas";
import { inferScannerSession, nyWallClock, scannerSessionBounds } from "../scanner/session";
import type { MarketRead } from "./market-source";
import { hasReviewedOpenAIGrant } from "./market-policy";

export type MarketBar = Readonly<{
  id: string;
  symbol: string;
  instrumentId: string;
  provider: "alpaca" | "massive";
  feed: FeedCoverage;
  latency: LatencyClass;
  usedFallback: boolean;
  licenseScopeId: string;
  // Signum surface checks only. External processing also needs a reviewed grant.
  aiAllowed: boolean;
  adjustment: "split";
  currency: "USD";
  interval: "1d" | "5m";
  providerTimestamp: string;
  publishedAt: null;
  requestedAt: string;
  receivedAt: string;
  startAt: string;
  endAt: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}>;
export type MarketSeries = Readonly<{
  daily: readonly MarketBar[];
  intraday: readonly MarketBar[];
}>;
export type MarketEvidence = Readonly<{
  symbol: string;
  cutoff: string;
  createdAt: string;
  eligibility: "current_only";
  session: ExtendedMarketSession;
  issuer: MarketSeries;
  benchmark: MarketSeries | null;
  limitations: readonly string[];
  aiAllowed: boolean;
}>;
export type MarketSource = (symbol: string) => Promise<MarketRead[]>;

// A serialized object cannot grant itself AI rights. Only the adapter can issue
// this deeply frozen, invocation-local capability. Nothing is persisted.
const captures = new WeakSet<MarketEvidence>();
export const MarketEvidenceSchema = z.custom<MarketEvidence>((value) =>
  captures.has(value as MarketEvidence),
);

const utc = z.iso.datetime({ precision: 3 });
const providerTime = z.iso.datetime({ offset: true });
const step = 300_000;
const day = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

// Provider daily labels are midnight New York, not midnight Chicago. Use the
// exchange calendar for session endpoints and for detecting holes in history.
function calendar(now: Date) {
  const { sessionDate } = scannerSessionBounds(now);
  const noon = Date.parse(sessionDate + "T17:00:00Z");
  const completed = [];
  const session = inferScannerSession(now);
  const open = nyWallClock(now, "0930").getTime();
  for (let i = 0; i < 40 && completed.length < 22; i++) {
    const date = new Date(noon - i * day);
    const bounds = scannerSessionBounds(date);
    if (bounds.sessionDate < "2024-01-01" || bounds.sessionDate > "2027-12-31") break;
    if (!bounds.isTradingDay) continue;
    const end = nyWallClock(date, bounds.regularCloseHm).getTime();
    if (end <= now.getTime())
      completed.push({
        midnight: nyWallClock(date, "0000").getTime(),
        start: nyWallClock(date, "0930").getTime(),
        end,
      });
  }
  return { completed, session, open, through: Math.floor(now.getTime() / step) * step };
}

export function marketBars(market: MarketEvidence) {
  return [
    ...market.issuer.daily,
    ...market.issuer.intraday,
    ...(market.benchmark?.daily ?? []),
    ...(market.benchmark?.intraday ?? []),
  ];
}

export function marketMarks(market: MarketEvidence, series: MarketSeries) {
  const regular = market.session === "regular";
  return {
    previous: series.daily.at(regular ? -1 : -2) ?? null,
    latest: (regular ? series.intraday : series.daily).at(-1) ?? null,
  };
}

// There is deliberately no "as of last year" parameter. A live backfill has
// today's receipt time, even when the vendor supplies yesterday's bar label.
export async function captureMarket(
  symbol: string,
  env: Env,
  source: MarketSource,
  now: () => Date = () => new Date(),
): Promise<MarketEvidence> {
  z.string()
    .regex(/^[A-Z]{1,8}$/)
    .parse(symbol);
  const license = licenseConfigFromEnv(env);
  assertSurfaceAllowed(license, "server_calculations");
  const reads = await source(symbol);
  const asOf = now();
  const cutoff = asOf.toISOString();
  const clock = calendar(asOf);
  const gaps = new Set(["current_only", "publication_unknown", "price_return_excludes_dividends"]);
  if (!clock.completed.length) gaps.add("calendar_unavailable");
  const canSend = license.acknowledged && license.permittedSurfaces.includes("ai_analysis_input");

  function collect(ticker: string, interval: MarketRead["interval"]): MarketBar[] {
    const gap = (reason: string): MarketBar[] => {
      gaps.add([ticker, interval, reason].join("_"));
      return [];
    };
    const matches = reads.filter((r) => r.symbol === ticker && r.interval === interval);
    if (matches.length !== 1) return gap(matches.length ? "ambiguous_batch" : "missing_batch");
    const read = matches[0];
    if (!read.batch)
      return gap(
        read.failure === "timeout" || read.failure === "provider_error"
          ? read.failure
          : "unavailable",
      );
    if (read.adjustment !== "split") return gap("unknown_adjustment");
    const { requestedAt, receivedAt } = read;
    if (
      !utc.safeParse(requestedAt).success ||
      !utc.safeParse(receivedAt).success ||
      requestedAt > receivedAt ||
      receivedAt > cutoff
    )
      return gap("invalid_receipt");
    const parsed = NormalizedBarBatchSchema.safeParse(read.batch);
    if (!parsed.success) return gap("invalid_batch");
    const batch = parsed.data;
    const {
      providerName: provider,
      feedCoverage: feed,
      latencyClass: latency,
      licenseScopeId,
    } = batch;
    if (
      batch.adjusted === false ||
      (provider === "massive" && batch.adjusted !== true) ||
      (provider !== "alpaca" && provider !== "massive") ||
      (provider !== env.MARKET_DATA_PRIMARY && provider !== env.MARKET_DATA_FALLBACK) ||
      (provider === "alpaca"
        ? feed !== env.ALPACA_STOCK_FEED
        : !["full_market", "delayed_15m"].includes(feed)) ||
      !["realtime", "delayed_15m"].includes(latency) ||
      (interval === "5m" && (latency !== "realtime" || feed === "delayed_15m")) ||
      licenseScopeId !== provider + ":" + license.scope ||
      !batch.permittedSurfaces.includes("server_calculations") ||
      !providerTime.safeParse(batch.retrievalTimestamp).success ||
      Date.parse(batch.retrievalTimestamp) > Date.parse(receivedAt)
    )
      return gap("ineligible_batch");
    const usedFallback = !!batch.usedFallback || provider !== env.MARKET_DATA_PRIMARY;
    if (usedFallback) gap("fallback");
    if (feed === "iex") gaps.add("iex_single_venue");
    if (provider === "massive") gaps.add("massive_plan_coverage_unverified");
    // Massive's default latency label does not prove a realtime subscription.
    // Never treat a partial delayed candle as the just-completed session.
    const delay =
      latency === "delayed_15m" ||
      feed === "delayed_15m" ||
      (provider === "massive" && interval === "1d")
        ? 15 * 60_000
        : 0;
    const requested = Math.min(Date.parse(requestedAt), Date.parse(batch.retrievalTimestamp));
    const byEnd = new Map<number, MarketBar>();
    const duplicate = new Set<number>();
    for (const row of batch.bars) {
      const { open, high, low, close, volume, instrumentId } = row;
      if (
        row.ticker !== ticker ||
        instrumentId !== provider + ":" + ticker ||
        row.interval !== interval ||
        row.providerName !== provider ||
        row.feedCoverage !== feed ||
        row.latencyClass !== latency ||
        row.licenseScopeId !== licenseScopeId ||
        row.currency !== "USD" ||
        !row.permittedSurfaces.includes("server_calculations") ||
        row.valueKind !== "normalized" ||
        !["primary", "secondary"].includes(row.sourceQuality ?? "") ||
        !providerTime.safeParse(row.retrievalTimestamp).success ||
        Date.parse(row.retrievalTimestamp) > Date.parse(receivedAt) ||
        (row.persistedAt != null &&
          (!providerTime.safeParse(row.persistedAt).success ||
            Date.parse(row.persistedAt) > Date.parse(receivedAt))) ||
        !providerTime.safeParse(row.barStart).success ||
        !providerTime.safeParse(row.providerTimestamp).success ||
        Date.parse(row.barStart) !== Date.parse(row.providerTimestamp) ||
        open == null ||
        high == null ||
        low == null ||
        close == null ||
        low <= 0 ||
        low > Math.min(open, close) ||
        high < Math.max(open, close) ||
        (volume != null && volume < 0)
      ) {
        gap("invalid_row");
        continue;
      }
      const label = Date.parse(row.barStart);
      const daily = interval === "1d";
      const window = daily
        ? clock.completed.find((w) => w.midnight === label || w.start === label)
        : { start: label, end: label + step };
      // Ignore out-of-window history, unfinished daily candles, pre/post and
      // off-grid prints. An in-flight request cannot prove a just-closed bar.
      if (!window || (!daily && (label < clock.open || label % step || window.end > clock.through)))
        continue;
      const { start, end } = window;
      if (
        end + delay > Math.min(requested, Date.parse(row.retrievalTimestamp)) ||
        (row.barEnd != null &&
          (!providerTime.safeParse(row.barEnd).success || Date.parse(row.barEnd) !== end))
      ) {
        gap("incomplete_bar");
        continue;
      }
      if (byEnd.has(end) || duplicate.has(end)) {
        duplicate.add(end);
        byEnd.delete(end);
        gap("duplicate_bar");
        continue;
      }
      const bar = {
        symbol: ticker,
        instrumentId,
        provider,
        feed,
        latency,
        usedFallback,
        licenseScopeId,
        aiAllowed:
          canSend &&
          batch.permittedSurfaces.includes("ai_analysis_input") &&
          row.permittedSurfaces.includes("ai_analysis_input"),
        adjustment: "split",
        currency: "USD",
        interval,
        providerTimestamp: iso(label),
        publishedAt: null,
        requestedAt,
        receivedAt,
        startAt: iso(start),
        endAt: iso(end),
        open,
        high,
        low,
        close,
        volume: volume ?? null,
      } as const;
      const id =
        "bar-" + createHash("sha256").update(JSON.stringify(bar)).digest("hex").slice(0, 20);
      byEnd.set(end, Object.freeze({ ...bar, id }));
    }
    if (interval === "5m") {
      if (!clock.completed.length || !byEnd.has(clock.through)) return gap("stale_or_missing_mark");
      if (!byEnd.has(clock.open + step)) gap("missing_session_open");
      return [...byEnd.values()].sort((a, b) => a.startAt.localeCompare(b.startAt));
    }
    const contiguous = [];
    for (const window of clock.completed) {
      const bar = byEnd.get(window.end);
      if (!bar) break;
      contiguous.push(bar);
    }
    if (contiguous.length < 22) gap("history_gap");
    return contiguous.reverse();
  }

  function series(ticker: string): MarketSeries {
    const daily = collect(ticker, "1d");
    let intraday = clock.session === "regular" ? collect(ticker, "5m") : [];
    const mark = intraday.at(-1);
    const previous = daily.at(-1);
    if (mark && previous && (mark.provider !== previous.provider || mark.feed !== previous.feed)) {
      gaps.add(ticker + "_incompatible_series");
      intraday = [];
    }
    return Object.freeze({ daily: Object.freeze(daily), intraday: Object.freeze(intraday) });
  }

  const issuer = series(symbol);
  const benchmark = symbol === "SPY" ? null : series("SPY");
  const current = clock.session === "regular" ? "intraday" : "daily";
  const mark = issuer[current].at(-1);
  const spy = benchmark?.[current].at(-1);
  if (
    benchmark &&
    (!mark ||
      !spy ||
      mark.provider !== spy.provider ||
      mark.feed !== spy.feed ||
      mark.endAt !== spy.endAt ||
      !issuer.daily.length ||
      !benchmark.daily.length ||
      (current === "daily" && (issuer.daily.length < 2 || benchmark.daily.length < 2)))
  ) {
    gaps.add("benchmark_unavailable_or_misaligned");
  }
  const data = {
    symbol,
    cutoff,
    createdAt: now().toISOString(),
    eligibility: "current_only" as const,
    session: clock.session,
    issuer,
    benchmark,
    limitations: Object.freeze([...gaps]),
    aiAllowed: false,
  };
  if (data.createdAt < cutoff) throw new Error("Research clock moved backwards");
  const bars = marketBars(data);
  // Include the benchmark and any fallback. Never infer processor rights
  // from the product scope stamped on a row by our own normalizer.
  data.aiAllowed =
    bars.length > 0 && bars.every((bar) => bar.aiAllowed && hasReviewedOpenAIGrant(bar));
  captures.add(data);
  return Object.freeze(data);
}
