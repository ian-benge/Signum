import { describe, expect, it } from "vitest";
import type { MarketBar, MarketEvidence } from "./market";
import { modelMeasurements } from "./market-policy";
import { MarketMeasurementSchema, marketMeasurements } from "./market-quant";

// Twenty-two consecutive sessions with Thanksgiving off and a shortened Friday.
const dates = (
  "11-18 11-19 11-20 11-23 11-24 11-25 11-27 11-30 " +
  "12-01 12-02 12-03 12-04 12-07 12-08 12-09 12-10 12-11 12-14 12-15 12-16 12-17 12-18"
).split(" ");
const cutoff = "2026-12-18T21:05:00.000Z";

function daily(date: string, index: number): MarketBar {
  const short = date === "11-27";
  return {
    id: `day-${index}`,
    symbol: "ABC",
    startAt: `2026-${date}T14:30:00.000Z`,
    endAt: `2026-${date}T${short ? "18" : "21"}:00:00.000Z`,
    interval: "1d",
    provider: "alpaca",
    feed: "iex",
    instrumentId: "alpaca:ABC",
    latency: "realtime",
    usedFallback: false,
    licenseScopeId: "alpaca:single_user_development",
    acknowledged: false,
    permittedSurfaces: ["server_calculations"],
    aiAllowed: false,
    currency: "USD",
    providerTimestamp: `2026-${date}T05:00:00.000Z`,
    publishedAt: null,
    requestedAt: cutoff,
    receivedAt: cutoff,
    adjustment: "split",
    open: 99 + index,
    high: 101 + index,
    low: 98 + index,
    close: 100 + index,
    volume: short ? 300 : index === 21 ? 2000 : 1000,
  };
}

function completed(days = dates.map(daily)): MarketEvidence {
  return {
    symbol: "ABC",
    session: "afterhours",
    cutoff,
    createdAt: cutoff,
    eligibility: "current_only",
    aiAllowed: false,
    issuer: { daily: days, intraday: [] },
    benchmark: null,
    limitations: ["Single-exchange coverage"],
  };
}

function active(): MarketEvidence {
  const cutoff = "2026-12-18T14:46:00.000Z";
  const prior = {
    ...daily("12-17", 20),
    requestedAt: cutoff,
    receivedAt: cutoff,
  };
  const opening: MarketBar = {
    ...prior,
    id: "open",
    interval: "5m",
    providerTimestamp: "2026-12-18T14:30:00.000Z",
    startAt: "2026-12-18T14:30:00.000Z",
    endAt: "2026-12-18T14:35:00.000Z",
    open: 125,
    high: 126,
    low: 124,
    close: 125,
  };
  const latest = {
    ...opening,
    id: "last",
    close: 126,
    providerTimestamp: "2026-12-18T14:40:00.000Z",
    startAt: "2026-12-18T14:40:00.000Z",
    endAt: "2026-12-18T14:45:00.000Z",
  };
  const spy = (bar: MarketBar, close: number) => ({
    ...bar,
    id: "spy-" + bar.id,
    symbol: "SPY",
    instrumentId: "alpaca:SPY",
    open: close,
    high: close,
    low: close,
    close,
  });
  return {
    ...completed(),
    cutoff,
    createdAt: cutoff,
    session: "regular",
    issuer: { daily: [prior], intraday: [opening, latest] },
    benchmark: { daily: [spy(prior, 400)], intraday: [spy(latest, 396)] },
  };
}

function measurements(market: MarketEvidence) {
  const rows = marketMeasurements(market);
  for (const row of rows) {
    MarketMeasurementSchema.parse(row);
    expect(row.startAt < row.endAt && row.endAt <= market.cutoff).toBe(true);
    expect(row.limitations).toEqual(market.limitations);
    expect(new Set(row.evidenceIds).size).toBe(row.evidenceIds.length);
  }
  return Object.fromEntries(rows.map((row) => [row.kind, row]));
}

describe("market measurements from the frozen bar series", () => {
  it("dates trailing returns at completed closes and cites every input to rolling statistics", () => {
    const market = completed();
    const rows = measurements(market);
    expect(rows.return_5_session_pct.value).toBeCloseTo(500 / 116);
    expect(rows.return_21_session_pct).toMatchObject({
      value: 21,
      evidenceIds: market.issuer.daily.map((bar) => bar.id),
    });
    expect(rows.sma_20_session_usd).toMatchObject({
      value: 111.5,
      unit: "USD",
    });
    expect(rows.sma_20_session_usd.evidenceIds).toHaveLength(20);
    expect(rows.realized_volatility_21_session_pct).toMatchObject({
      value: 0.81,
      unit: "percent",
      startAt: "2026-11-18T21:00:00.000Z",
      evidenceIds: market.issuer.daily.map((bar) => bar.id),
    });
    expect(rows.intraday_return_pct.evidenceIds).toEqual(["day-21"]);
    expect(rows.volume_shares).toMatchObject({ value: 2000, unit: "shares" });
    expect(rows.relative_volume_20_session).toMatchObject({
      value: 2,
      unit: "multiple",
    });
    expect(rows.relative_volume_20_session.evidenceIds).toHaveLength(21);
    expect(rows.relative_volume_20_session.evidenceIds).not.toContain("day-6");
    expect(rows.spy_return_pct).toBeUndefined();
  });

  it("keeps prices, absolute changes, share counts and unknown future metrics local", () => {
    const rows = marketMeasurements(completed());
    expect(rows).toHaveLength(14);
    expect(rows.map((row) => row.kind)).toEqual(
      expect.arrayContaining([
        "rsi_14",
        "close_vs_sma_20_session_pct",
        "drawdown_20_session_pct",
        "up_sessions_10_pct",
        "realized_volatility_5_session_pct",
      ]),
    );
    const future = {
      ...rows[0],
      kind: "future_signal",
    } as unknown as (typeof rows)[number];
    const projected = modelMeasurements([...rows, future, { ...rows[0], unit: "USD" }]);
    expect(projected.map(({ kind }) => kind)).toEqual([
      "return_pct",
      "intraday_return_pct",
      "return_5_session_pct",
      "return_21_session_pct",
      "relative_volume_20_session",
      "realized_volatility_21_session_pct",
    ]);
  });

  it("retains genuine zeroes and omits measurements with too little history", () => {
    expect(marketMeasurements(completed([]))).toEqual([]);
    const days = dates
      .map(daily)
      .slice(1)
      .map((bar) => ({ ...bar, open: 120, low: 120, high: 120, close: 120 }));
    const rows = measurements(completed(days));
    expect(rows.change_usd.value).toBe(0);
    expect(rows.return_5_session_pct.value).toBe(0);
    expect(rows.sma_20_session_usd.value).toBe(120);
    expect(rows.return_21_session_pct).toBeUndefined();
    expect(rows.realized_volatility_21_session_pct).toBeUndefined();
    expect(rows.relative_volume_20_session).toBeUndefined();
    expect(rows.return_pct.id).not.toBe(rows.change_usd.id);
  });

  it("binds each stable measurement ID to the value and ordered input versions", () => {
    const market = active();
    const first = measurements(market);
    expect(measurements(active())).toEqual(first);
    const [opening, last] = market.issuer.intraday;
    for (const mark of [
      { ...last, close: 125 },
      { ...last, id: "revision" },
    ]) {
      const next = measurements({
        ...market,
        issuer: { ...market.issuer, intraday: [opening, mark] },
      });
      expect(next.return_pct.id).not.toBe(first.return_pct.id);
      expect(next.relative_to_spy_pp.id).not.toBe(first.relative_to_spy_pp.id);
      expect(next.spy_return_pct.id).toBe(first.spy_return_pct.id);
    }
  });

  it("requires a full current day, known volumes and a positive baseline for relative volume", () => {
    const days = dates.map(daily);
    for (const bars of [
      days.map((bar, i) => ({ ...bar, volume: i === 4 ? null : bar.volume })),
      days.map((bar, i) => ({ ...bar, volume: i === 21 ? 1000 : 0 })),
      days.map((bar, i) => (i === 21 ? { ...bar, endAt: "2026-12-18T18:00:00.000Z" } : bar)),
    ])
      expect(measurements(completed(bars)).relative_volume_20_session).toBeUndefined();
    const missing = measurements(completed(days.map((bar) => ({ ...bar, volume: null }))));
    expect(missing.volume_shares).toBeUndefined();
    expect(missing.relative_volume_20_session).toBeUndefined();
  });

  it("distinguishes previous close, session open and an aligned SPY spread", () => {
    const rows = measurements(active());
    expect(rows.return_pct).toMatchObject({
      value: 5,
      unit: "percent",
      evidenceIds: ["day-20", "last"],
      startAt: "2026-12-17T21:00:00.000Z",
      endAt: "2026-12-18T14:45:00.000Z",
    });
    expect(rows.change_usd.value).toBe(6);
    expect(rows.intraday_return_pct).toMatchObject({
      value: 0.8,
      evidenceIds: ["open", "last"],
      startAt: "2026-12-18T14:30:00.000Z",
    });
    expect(rows.spy_return_pct.value).toBe(-1);
    expect(rows.relative_to_spy_pp).toMatchObject({
      value: 6,
      unit: "percentage_points",
      evidenceIds: ["day-20", "last", "spy-day-20", "spy-last"],
    });
    expect(rows.volume_shares.endAt).toBe("2026-12-17T21:00:00.000Z");
  });

  it("never infers an opening price from a later bar or requires two prints in the first interval", () => {
    const market = active();
    const { issuer } = market;
    const [opening, latest] = issuer.intraday;
    const late = measurements({
      ...market,
      issuer: { ...issuer, intraday: [latest] },
    });
    expect(late.intraday_return_pct).toBeUndefined();
    expect(late.return_pct.value).toBe(5);
    const first = measurements({
      ...market,
      issuer: { ...issuer, intraday: [opening] },
    });
    expect(first.intraday_return_pct).toMatchObject({
      value: 0,
      evidenceIds: ["open"],
    });
  });

  it("omits both benchmark claims on an unmatched date, interval, feed, provider or symbol", () => {
    const market = active();
    const { daily, intraday } = market.benchmark!;
    const last = intraday[0];
    for (const benchmark of [
      { daily: [{ ...daily[0], endAt: "2026-12-16T21:00:00.000Z" }], intraday },
      { daily, intraday: [{ ...last, endAt: "2026-12-18T14:40:00.000Z" }] },
      { daily, intraday: [{ ...last, interval: "1d" as const }] },
      { daily, intraday: [{ ...last, feed: "sip" as const }] },
      { daily, intraday: [{ ...last, provider: "massive" as const }] },
      { daily, intraday: [{ ...last, symbol: "QQQ" }] },
    ]) {
      const rows = measurements({ ...market, benchmark });
      expect(rows.return_pct.value).toBe(5);
      expect(rows.spy_return_pct).toBeUndefined();
      expect(rows.relative_to_spy_pp).toBeUndefined();
    }
    const self = measurements({
      ...market,
      symbol: "SPY",
      issuer: market.benchmark!,
    });
    expect(self.spy_return_pct).toBeUndefined();
    expect(self.relative_to_spy_pp).toBeUndefined();
  });
});

// 26 consecutive trading days, including the Friday half-session. There are
// exactly 25 full days for the two non-overlapping participation windows.
const extendedDates = ["11-12", "11-13", "11-16", "11-17", ...dates];
function extendedSeries(price: (index: number) => number, symbol = "ABC"): MarketBar[] {
  return extendedDates.map((date, i) => {
    const bar = daily(date, i);
    const close = price(i);
    return {
      ...bar,
      symbol,
      instrumentId: "alpaca:" + symbol,
      id: symbol + "-" + i,
      open: close,
      high: close + 1,
      low: close - 1,
      close,
      volume: date === "11-27" ? 50_000 : i >= 21 ? 3000 : 1000,
    };
  });
}

function paired(issuer: MarketBar[], spy: MarketBar[]): MarketEvidence {
  return { ...completed(issuer), benchmark: { daily: spy, intraday: [] } };
}

describe("extended daily technical research", () => {
  it("dates Massive volume independently of prices and skips ratios spanning the overnight change", () => {
    const days = extendedSeries((i) => 100 + i).map((bar) => ({
      ...bar,
      provider: "massive" as const,
      feed: "eod" as const,
      latency: "eod" as const,
      providerTimestamp:
        bar.endAt.slice(0, 10) >= "2026-12-07"
          ? bar.endAt.slice(0, 10) + "T02:00:00.000Z"
          : bar.providerTimestamp,
    }));
    const rows = measurements({
      ...completed(days),
      cutoff: "2026-12-19T01:15:00.000Z",
    });
    expect(rows.volume_shares).toMatchObject({
      value: 3000,
      startAt: "2026-12-18T02:00:00.000Z",
      endAt: "2026-12-19T01:00:00.000Z",
    });
    expect(rows.volume_shares.method).toContain("overnight");
    expect(rows.intraday_return_pct.endAt).toBe("2026-12-18T21:00:00.000Z");
    expect(rows.return_21_session_pct).toBeDefined();
    expect(rows.relative_volume_20_session).toBeUndefined();
    expect(rows.relative_volume_5_vs_20_session).toBeUndefined();
    const early = measurements(completed(days.slice(0, 11)));
    expect(early.volume_shares).toMatchObject({
      startAt: "2026-11-27T09:00:00.000Z",
      endAt: "2026-11-27T22:00:00.000Z",
    });
    expect(early.volume_shares.method).not.toContain("overnight");
  });

  it("measures pullback, trend persistence and Wilder smoothing from the complete cited history", () => {
    const days = extendedSeries((i) => (i === 25 ? 119 : 100 + i));
    const rows = measurements(completed(days));
    // 106 to 124 followed by 119. The last drop of five comes after 24 gains of one.
    expect(rows.sma_20_session_usd.value).toBeCloseTo(115.2);
    expect(rows.close_vs_sma_20_session_pct.value).toBeCloseTo((3.8 / 115.2) * 100);
    expect(rows.drawdown_20_session_pct.value).toBeCloseTo(-500 / 124);
    expect(rows.drawdown_20_session_pct.evidenceIds).toEqual(days.slice(-20).map((bar) => bar.id));
    expect(rows.up_sessions_10_pct.value).toBe(90);
    expect(rows.up_sessions_10_pct.evidenceIds).toHaveLength(11);
    expect(rows.rsi_14.value).toBeCloseTo((100 * 13) / 18);
    expect(rows.rsi_14.unit).toBe("index_points");
    expect(rows.rsi_14.evidenceIds).toEqual(days.map((bar) => bar.id));
    const revised = days.map((bar, i) => (i === 0 ? { ...bar, id: "revised" } : bar));
    const changed = measurements(completed(revised));
    expect(changed.rsi_14.id).not.toEqual(rows.rsi_14.id);
    expect(changed.close_vs_sma_20_session_pct.id).toEqual(rows.close_vs_sma_20_session_pct.id);
  });

  it("distinguishes sample volatility windows and a single move from a flat series", () => {
    const flat = measurements(completed(extendedSeries(() => 100)));
    expect(flat.rsi_14).toBeUndefined();
    expect(flat.realized_volatility_5_session_pct.value).toBe(0);
    expect(flat.up_sessions_10_pct.value).toBe(0);
    expect(flat.drawdown_20_session_pct.value).toBe(0);
    const jump = measurements(completed(extendedSeries((i) => (i === 25 ? 110 : 100))));
    expect(jump.rsi_14.value).toBe(100);
    expect(jump.up_sessions_10_pct.value).toBe(10);
    // For one nonzero log return r in n observations the sample deviation is |r|/√n.
    for (const period of [5, 21]) {
      const row = jump[`realized_volatility_${period}_session_pct`];
      expect(row.value).toBeCloseTo(100 * Math.log(1.1) * Math.sqrt(252 / period), 2);
      expect(row.evidenceIds).toHaveLength(period + 1);
    }
  });

  it("compares disjoint full-session feed volume windows without filling unknowns or short days", () => {
    const days = extendedSeries((i) => 100 + i);
    const rows = measurements(completed(days));
    const ratio = rows.relative_volume_5_vs_20_session;
    expect(ratio).toMatchObject({
      value: 3,
      unit: "multiple",
      startAt: days[0].startAt,
    });
    expect(ratio.evidenceIds).toEqual(
      days.filter((bar) => bar.id !== "ABC-10").map((bar) => bar.id),
    );
    expect(rows.relative_volume_20_session.value).toBeCloseTo(3000 / 1400);
    for (const history of [
      days.slice(1),
      days.map((bar, i) => ({ ...bar, volume: i === 3 ? null : bar.volume })),
      days.map((bar, i) => ({ ...bar, volume: i === 22 ? null : bar.volume })),
      days.map((bar, i) => ({ ...bar, volume: i < 21 ? 0 : bar.volume })),
      days.map((bar, i) => (i === 25 ? { ...bar, endAt: "2026-12-18T18:00:00.000Z" } : bar)),
    ]) {
      expect(measurements(completed(history)).relative_volume_5_vs_20_session).toBeUndefined();
    }
    const quiet = days.map((bar, i) => ({
      ...bar,
      volume: i >= 21 ? 0 : bar.volume,
    }));
    expect(measurements(completed(quiet)).relative_volume_5_vs_20_session.value).toBe(0);
  });

  it("uses paired arithmetic returns, SPY as the beta denominator and aligned cumulative spreads", () => {
    // Each series has one nonzero return on a different day. For this pair,
    // correlation is -1/(n-1) and beta scales it by the ratio of jump sizes.
    const days = extendedSeries((i) => (i >= 24 ? 120 : 100));
    const spy = extendedSeries((i) => (i >= 12 ? 440 : 400), "SPY");
    const rows = measurements(paired(days, spy));
    expect(Object.keys(rows)).toHaveLength(21);
    expect(rows.relative_to_spy_5_session_pp.value).toBeCloseTo(20);
    expect(rows.relative_to_spy_21_session_pp.value).toBeCloseTo(10);
    expect(rows.spy_correlation_21_session.value).toBeCloseTo(-0.05, 10);
    expect(rows.spy_beta_21_session.value).toBeCloseTo(-0.1, 10);
    expect(rows.spy_beta_21_session.unit).toBe("coefficient");
    const inputs = [...days.slice(-22), ...spy.slice(-22)].map((bar) => bar.id);
    expect(rows.spy_beta_21_session.evidenceIds).toEqual(inputs);
    expect(rows.spy_correlation_21_session.evidenceIds).toEqual(inputs);
    expect(rows.relative_to_spy_21_session_pp.evidenceIds).toEqual(inputs);
    expect(rows.relative_to_spy_5_session_pp.evidenceIds).toHaveLength(12);
  });

  it("recovers the same SPY risk for two issuers only with matching return definitions", () => {
    // Independent reference: pairwise differences, not the engine's centered dot products.
    // n * (n - 1) gives sample covariance. Reconstruct prices from known simple returns.
    function covariance(x: number[], y: number[]) {
      let sum = 0;
      for (let i = 0; i < x.length; i++)
        for (let j = 0; j < i; j++) sum += (x[i] - x[j]) * (y[i] - y[j]);
      return sum / (x.length * (x.length - 1));
    }
    const annual = (x: number[]) => 100 * Math.sqrt(252 * covariance(x, x));
    function path(returns: number[], ticker: string) {
      const closes = [100];
      for (const move of returns) closes.push(closes.at(-1)! * (1 + move));
      // A large move immediately outside the measured window must have no effect.
      return extendedSeries((i) => (i < 4 ? 25 : closes[i - 4]), ticker);
    }
    const index = dates.slice(1).map((_, i) => (i === 7 ? 0.06 : ((i % 5) - 2) / 100));
    const spy = path(index, "SPY");
    const implied = [];
    const mixed = [];
    for (const slope of [5, -0.7]) {
      const issuer = index.map((move, i) => slope * move + ((i % 3) - 1) / 200);
      const rows = measurements(paired(path(issuer, "ABC"), spy));
      const beta = rows.spy_beta_21_session.value;
      const rho = rows.spy_correlation_21_session.value;
      const logVol = annual(issuer.map(Math.log1p));
      expect(beta).toBeCloseTo(covariance(issuer, index) / covariance(index, index), 11);
      expect(beta).toBeCloseTo((rho * annual(issuer)) / annual(index), 11);
      expect(rows.realized_volatility_21_session_pct.value).toBeCloseTo(logVol, 2);
      expect(rows.realized_volatility_21_session_pct.evidenceIds).toEqual(
        rows.spy_beta_21_session.evidenceIds.slice(0, 22),
      );
      implied.push((rho * annual(issuer)) / beta);
      mixed.push((rho * logVol) / beta);
    }
    expect(implied[0]).toBeCloseTo(annual(index), 10);
    expect(implied[1]).toBeCloseTo(annual(index), 10);
    expect(Math.abs(mixed[0] - mixed[1])).toBeGreaterThan(0.1);
  });

  it("suppresses undefined benchmark ratios while preserving zero beta and usable comparisons", () => {
    const flat = extendedSeries(() => 100);
    const variableSpy = extendedSeries((i) => 400 + i, "SPY");
    const stableIssuer = measurements(paired(flat, variableSpy));
    expect(stableIssuer.spy_beta_21_session.value).toBe(0);
    expect(stableIssuer.spy_correlation_21_session).toBeUndefined();
    for (const spy of [
      extendedSeries(() => 400, "SPY"),
      extendedSeries((i) => 400 * 1.01 ** i, "SPY"),
    ]) {
      const rows = measurements(
        paired(
          extendedSeries((i) => 100 + i),
          spy,
        ),
      );
      expect(rows.spy_beta_21_session).toBeUndefined();
      expect(rows.spy_correlation_21_session).toBeUndefined();
      expect(rows.relative_to_spy_21_session_pp).toBeDefined();
    }
  });

  it("requires every paired session to align, even when the endpoints are a match", () => {
    const days = extendedSeries((i) => 100 + i);
    const spy = extendedSeries((i) => 400 + i, "SPY");
    for (const mismatch of [
      { feed: "sip" as const },
      { provider: "massive" as const },
      { interval: "5m" as const },
      { symbol: "QQQ" },
      { startAt: spy[12].startAt },
      { endAt: spy[12].endAt },
    ]) {
      const misaligned = spy.map((bar, i) => (i === 13 ? { ...bar, ...mismatch } : bar));
      const rows = measurements(paired(days, misaligned));
      expect(rows.relative_to_spy_21_session_pp).toBeUndefined();
      expect(rows.spy_correlation_21_session).toBeUndefined();
      expect(rows.spy_beta_21_session).toBeUndefined();
      expect(rows.relative_to_spy_5_session_pp).toBeDefined();
      expect(rows.return_21_session_pct).toBeDefined();
    }
    const self = measurements({ ...paired(spy, spy), symbol: "SPY" });
    expect(self.relative_to_spy_5_session_pp).toBeUndefined();
    expect(self.spy_beta_21_session).toBeUndefined();
  });

  it.each([
    ["realized_volatility_5_session_pct", 6],
    ["relative_to_spy_5_session_pp", 6],
    ["up_sessions_10_pct", 11],
    ["rsi_14", 15],
    ["drawdown_20_session_pct", 20],
    ["close_vs_sma_20_session_pct", 20],
    ["spy_correlation_21_session", 22],
    ["spy_beta_21_session", 22],
    ["relative_to_spy_21_session_pp", 22],
  ] as const)("enforces the %s warm-up with historical samples", (kind, required) => {
    const days = extendedSeries((i) => 100 + i);
    const spy = extendedSeries((i) => 400 + i, "SPY");
    const sample = (n: number) =>
      measurements({
        ...paired(days.slice(-n), spy.slice(-n)),
        eligibility: "historical_sample",
      });
    expect(sample(required - 1)[kind]).toBeUndefined();
    expect(sample(required)[kind]).toBeDefined();
  });
});
