import { createHash } from "node:crypto";
import { z } from "zod";
import type { Env } from "../env";
import { dependenciesAllowed, surfaceAllows, type SourceRights } from "../ai/evidence-policy";
import { assertSurfaceAllowed, licenseConfigFromEnv } from "../market-data/licensing";
import {
  NormalizedBarBatchSchema,
  type ExtendedMarketSession,
  type FeedCoverage,
  type LatencyClass,
} from "../market-data/schemas";
import { inferScannerSession, nyWallClock, scannerSessionBounds } from "../scanner/session";
import {
  massiveEodDate,
  massiveOvernightStart,
  sourceAccount,
  type MarketRead,
} from "./market-source";
import {
  hasReviewedOpenAIGrant,
  massiveTechnicalProjection,
  modelMeasurements,
} from "./market-policy";
import type { MarketMeasurement } from "./market-quant";
import { archiveVersion, isArchiveSymbol, readArchiveSeries } from "./equity-archive";
import { assertLocalExecution } from "./execution";

export type MarketBar = SourceRights &
  Readonly<{
    id: string;
    symbol: string;
    instrumentId: string;
    provider: "alpaca" | "massive" | "synthetic" | "kaggle";
    feed: FeedCoverage;
    latency: LatencyClass;
    usedFallback: boolean;
    licenseScopeId: string;
    // Signum surface checks only. External processing also needs a reviewed grant.
    aiAllowed: boolean;
    adjustment: "split" | "split_dividend";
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
  eligibility: "current_only" | "historical_sample";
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
const massiveTechnicalCaptures = new WeakSet<MarketEvidence>();
export function technicalCapture(market?: MarketEvidence) {
  return !!market && (archiveCaptures.has(market) || massiveTechnicalCaptures.has(market));
}
// Keep credential bindings outside the state, trace and content IDs.
const accounts = new WeakMap<MarketBar, string>();
const processors = new WeakMap<MarketEvidence, string>();
export function boundProcessor(market: MarketEvidence) {
  return processors.get(market);
}

function permitted(bar: MarketBar, market: MarketEvidence) {
  if (bar.provider === "synthetic") return fictionalCaptures.has(market);
  if (bar.provider === "kaggle") {
    return (
      archiveCaptures.has(market) &&
      bar.adjustment === "split_dividend" &&
      hasReviewedOpenAIGrant(bar, archiveVersion(bar), processors.get(market))
    );
  }
  return (
    bar.aiAllowed &&
    hasReviewedOpenAIGrant(
      bar,
      accounts.get(bar),
      processors.get(market),
      massiveTechnicalCaptures.has(market) ? massiveTechnicalProjection : undefined,
    )
  );
}

export function authorizedMeasurements(
  market: MarketEvidence,
  measurements: readonly MarketMeasurement[],
) {
  if (!captures.has(market) || !market.aiAllowed) return [];
  const bars = marketBars(market);
  const index = new Map(bars.map((bar) => [bar.id, bar]));
  // Both complete series are required for the EOD projection, including after
  // a revocation between the token counter and the generation request.
  const paired = massiveTechnicalCaptures.has(market);
  if (paired && !bars.every((bar) => permitted(bar, market))) return [];
  const selected = modelMeasurements(measurements, technicalCapture(market)).filter((item) =>
    dependenciesAllowed(item.evidenceIds, index, (bar) => paired || permitted(bar, market)),
  );
  return selected.some((item) => item.kind === "return_pct") ? selected : [];
}

export const MarketEvidenceSchema = z.custom<MarketEvidence>((value) =>
  captures.has(value as MarketEvidence),
);

// A reviewed, content-bound public license needs no vendor account mapping.
// This capability cannot be created with injected bars, CLI switches or copies.
const archiveCaptures = new WeakSet<MarketEvidence>();
export async function captureEquityArchive(symbol: string, processorFingerprint?: string) {
  assertLocalExecution(!!processorFingerprint);
  if (!isArchiveSymbol(symbol)) throw new Error("Unsupported archive symbol");
  const signal = AbortSignal.timeout(20_000);
  const [issuer, benchmark] = await Promise.all([
    readArchiveSeries(symbol, signal),
    symbol === "SPY" ? null : readArchiveSeries("SPY", signal).catch(() => null),
  ]);
  const cutoff = new Date().toISOString();
  const data = {
    symbol,
    cutoff,
    createdAt: cutoff,
    eligibility: "historical_sample" as const,
    session: "closed" as const,
    issuer,
    benchmark,
    limitations: Object.freeze([
      "historical_sample_only",
      "not_point_in_time",
      "publication_unknown",
      "split_and_dividend_adjusted",
      "volume_coverage_and_adjustment_unknown",
      ...(symbol !== "SPY" && !benchmark ? ["benchmark_unavailable"] : []),
    ]),
    aiAllowed: false,
  };
  if (processorFingerprint) processors.set(data, processorFingerprint);
  archiveCaptures.add(data);
  data.aiAllowed =
    issuer.daily.length >= 2 && issuer.daily.slice(-2).every((bar) => permitted(bar, data));
  captures.add(data);
  return Object.freeze(data);
}

// A fixed, credential-free example for exercising the market contract.
// It accepts no quotes, ticker, source, fixture file or caller-defined rows.
// Real capture rejects this provider, even if its symbol happens to be QFLX.
const fictionalCaptures = new WeakSet<MarketEvidence>();
export function fictionalMarket(processorFingerprint: string): MarketEvidence {
  const cutoff = "2026-12-18T22:00:00.000Z";
  function series(symbol: "QFLX" | "SPY", last: number): MarketSeries {
    const daily = [17, 18].map((day): MarketBar => {
      const date = "2026-12-" + day;
      const label = date + "T05:00:00.000Z";
      return Object.freeze({
        id: "fictional-" + symbol + "-" + day,
        symbol,
        instrumentId: "synthetic:" + symbol,
        provider: "synthetic",
        feed: "unknown",
        latency: "mock",
        usedFallback: false,
        licenseScopeId: "synthetic",
        acknowledged: false,
        permittedSurfaces: Object.freeze(["server_calculations"] as const),
        aiAllowed: true,
        adjustment: "split",
        currency: "USD",
        interval: "1d",
        providerTimestamp: label,
        publishedAt: null,
        requestedAt: cutoff,
        receivedAt: cutoff,
        startAt: date + "T14:30:00.000Z",
        endAt: date + "T21:00:00.000Z",
        open: day === 17 ? 99 : 101,
        high: 110,
        low: 90,
        close: day === 17 ? 100 : last,
        volume: null,
      });
    });
    return Object.freeze({ daily: Object.freeze(daily), intraday: Object.freeze([]) });
  }
  const market: MarketEvidence = Object.freeze({
    symbol: "QFLX",
    cutoff,
    createdAt: cutoff,
    eligibility: "current_only",
    session: "afterhours",
    issuer: series("QFLX", 104),
    benchmark: series("SPY", 101),
    limitations: Object.freeze(["fictional_prices", "short_history"]),
    aiAllowed: true,
  });
  fictionalCaptures.add(market);
  captures.add(market);
  processors.set(market, processorFingerprint);
  return market;
}

const utc = z.iso.datetime({ precision: 3 });
const providerTime = z.iso.datetime({ offset: true });
const step = 300_000;
const day = 86_400_000;
// Reuse the existing 65-calendar-day read. This leaves room for holidays,
// early closes and the two non-overlapping 5 + 20 session volume windows.
const historySessions = 40;
const iso = (ms: number) => new Date(ms).toISOString();

// The price window follows the regular US session. Massive's daily custom
// bars changed their label from midnight to 21:00 ET on the preceding date.
// https://massive.com/knowledge-base/article/what-timezone-are-massives-timestamps-in
function calendar(now: Date, includeMassive: boolean) {
  const { sessionDate } = scannerSessionBounds(now);
  const noon = Date.parse(sessionDate + "T17:00:00Z");
  const completed = [];
  const eodDate = includeMassive ? massiveEodDate(now) : null;
  const session = inferScannerSession(now);
  const open = nyWallClock(now, "0930").getTime();
  // A regular close can precede today's EOD release. Keep one extra session.
  for (let i = 0; i < 65 && completed.length < historySessions + Number(includeMassive); i++) {
    const date = new Date(noon - i * day);
    const bounds = scannerSessionBounds(date);
    if (bounds.sessionDate < "2024-01-01" || bounds.sessionDate > "2027-12-31") break;
    if (!bounds.isTradingDay) continue;
    const end = nyWallClock(date, bounds.regularCloseHm).getTime();
    if (end <= now.getTime()) {
      const midnight = nyWallClock(date, "0000").getTime();
      completed.push({
        date: bounds.sessionDate,
        midnight,
        massiveLabel:
          bounds.sessionDate >= massiveOvernightStart ? midnight - 3 * 3_600_000 : midnight,
        releasedAt: includeMassive ? nyWallClock(date, "2015").getTime() : null,
        start: nyWallClock(date, "0930").getTime(),
        end,
      });
    }
  }
  return {
    completed: completed.slice(0, historySessions),
    eod: eodDate ? completed.filter((w) => w.date <= eodDate).slice(0, historySessions) : [],
    session,
    open,
    through: Math.floor(now.getTime() / step) * step,
  };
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
  const regular = market.session === "regular" && series.daily.at(-1)?.latency !== "eod";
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
  processorFingerprint?: string,
  projection?: typeof massiveTechnicalProjection,
): Promise<MarketEvidence> {
  z.string()
    .regex(/^[A-Z]{1,8}$/)
    .parse(symbol);
  const license = licenseConfigFromEnv(env);
  assertSurfaceAllowed(license, "server_calculations");
  const reads = await source(symbol);
  const asOf = now();
  const cutoff = asOf.toISOString();
  const clock = calendar(
    asOf,
    reads.some((read) => read.batch?.providerName === "massive"),
  );
  const gaps = new Set(["current_only", "publication_unknown", "price_return_excludes_dividends"]);
  if (!clock.completed.length) gaps.add("calendar_unavailable");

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
      (provider === "massive"
        ? interval !== "1d" || feed !== "eod" || latency !== "eod"
        : feed !== env.ALPACA_STOCK_FEED ||
          !["realtime", "delayed_15m"].includes(latency) ||
          (interval === "5m" && latency !== "realtime")) ||
      licenseScopeId !== provider + ":" + license.scope ||
      !batch.permittedSurfaces.includes("server_calculations") ||
      !providerTime.safeParse(batch.retrievalTimestamp).success ||
      Date.parse(batch.retrievalTimestamp) > Date.parse(receivedAt)
    )
      return gap("ineligible_batch");
    const usedFallback = !!batch.usedFallback || provider !== env.MARKET_DATA_PRIMARY;
    if (usedFallback) gap("fallback");
    if (feed === "iex") gaps.add("iex_single_venue");
    const massive = provider === "massive";
    const expected = massive ? clock.eod : clock.completed;
    if (massive) {
      gaps.add("massive_plan_coverage_unverified");
      gaps.add("massive_released_eod_only");
      gaps.add("massive_volume_includes_extended_hours");
      if (expected[0]?.date !== clock.completed[0]?.date) gap("awaiting_eod_release");
    }
    const delay = latency === "delayed_15m" ? 15 * 60_000 : 0;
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
        ? expected.find((w) =>
            massive ? w.massiveLabel === label : w.midnight === label || w.start === label,
          )
        : { start: label, end: label + step, releasedAt: null };
      // Ignore out-of-window history, unfinished daily candles, pre/post and
      // off-grid prints. An in-flight request cannot prove a just-closed bar.
      if (!window || (!daily && (label < clock.open || label % step || window.end > clock.through)))
        continue;
      const { start, end } = window;
      if (
        (massive ? window.releasedAt! : end + delay) >
          Math.min(requested, Date.parse(row.retrievalTimestamp)) ||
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
      const rights = {
        symbol: ticker,
        provider,
        feed,
        latency,
        interval,
        licenseScopeId,
        acknowledged: license.acknowledged,
        permittedSurfaces: Object.freeze(
          license.permittedSurfaces.filter(
            (surface) =>
              batch.permittedSurfaces.includes(surface) && row.permittedSurfaces.includes(surface),
          ),
        ),
      } as const;
      if (!surfaceAllows(rights, "local_quant")) continue;
      const bar = {
        ...rights,
        instrumentId,
        usedFallback,
        aiAllowed: env.NODE_ENV !== "production" && surfaceAllows(rights, "personal_inference"),
        adjustment: "split",
        currency: "USD",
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
      const frozen = Object.freeze({ ...bar, id });
      const account = sourceAccount(read);
      if (account) accounts.set(frozen, account);
      byEnd.set(end, frozen);
    }
    if (interval === "5m") {
      if (!clock.completed.length || !byEnd.has(clock.through)) return gap("stale_or_missing_mark");
      if (!byEnd.has(clock.open + step)) gap("missing_session_open");
      return [...byEnd.values()].sort((a, b) => a.startAt.localeCompare(b.startAt));
    }
    const contiguous = [];
    for (const window of expected) {
      const bar = byEnd.get(window.end);
      if (!bar) break;
      contiguous.push(bar);
    }
    if (contiguous.length < 22) gap("history_gap");
    if (
      massive &&
      contiguous.length &&
      contiguous[0].endAt.slice(0, 10) >= massiveOvernightStart &&
      contiguous.at(-1)!.endAt.slice(0, 10) < massiveOvernightStart
    )
      gap("volume_session_definition_changed");
    return contiguous.reverse();
  }

  function series(ticker: string): MarketSeries {
    const daily = collect(ticker, "1d");
    let intraday =
      clock.session === "regular" &&
      daily.at(-1)?.latency !== "eod" &&
      env.MARKET_DATA_PRIMARY !== "massive"
        ? collect(ticker, "5m")
        : [];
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
  const current =
    clock.session === "regular" && issuer.daily.at(-1)?.latency !== "eod" ? "intraday" : "daily";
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
  if (processorFingerprint) processors.set(data, processorFingerprint);
  if (projection === massiveTechnicalProjection) {
    massiveTechnicalCaptures.add(data);
    data.aiAllowed =
      env.NODE_ENV === "development" &&
      env.MARKET_DATA_PRIMARY === "massive" &&
      env.MARKET_DATA_FALLBACK === "none" &&
      license.scope === "single_user_development" &&
      ["NVDA", "AAPL"].includes(symbol) &&
      issuer.daily.length >= 22 &&
      !!benchmark &&
      benchmark.daily.length >= 22 &&
      !!mark &&
      mark.endAt === spy?.endAt &&
      mark.endAt.slice(0, 10) === massiveEodDate(new Date()) &&
      marketBars(data).every(
        (bar) =>
          bar.provider === "massive" &&
          !bar.usedFallback &&
          bar.interval === "1d" &&
          bar.feed === "eod" &&
          bar.latency === "eod" &&
          bar.adjustment === "split" &&
          permitted(bar, data),
      );
  } else {
    // Legacy single-pass research permits optional measurements individually.
    const { previous, latest } = marketMarks(data, issuer);
    data.aiAllowed = !!previous && !!latest && permitted(previous, data) && permitted(latest, data);
  }
  captures.add(data);
  return Object.freeze(data);
}
