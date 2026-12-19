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
  const prior = { ...daily("12-17", 20), requestedAt: cutoff, receivedAt: cutoff };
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
      evidenceIds: ["day-0", "day-21"],
    });
    expect(rows.sma_20_session_usd).toMatchObject({ value: 111.5, unit: "USD" });
    expect(rows.sma_20_session_usd.evidenceIds).toHaveLength(20);
    expect(rows.realized_volatility_21_session_pct).toMatchObject({
      value: 0.81,
      unit: "percent",
      startAt: "2026-11-18T21:00:00.000Z",
      evidenceIds: market.issuer.daily.map((bar) => bar.id),
    });
    expect(rows.intraday_return_pct.evidenceIds).toEqual(["day-21"]);
    expect(rows.volume_shares).toMatchObject({ value: 2000, unit: "shares" });
    expect(rows.relative_volume_20_session).toMatchObject({ value: 2, unit: "multiple" });
    expect(rows.relative_volume_20_session.evidenceIds).toHaveLength(21);
    expect(rows.relative_volume_20_session.evidenceIds).not.toContain("day-6");
    expect(rows.spy_return_pct).toBeUndefined();
  });

  it("keeps prices, absolute changes, share counts and unknown future metrics local", () => {
    const rows = marketMeasurements(completed());
    expect(rows).toHaveLength(9);
    const future = { ...rows[0], kind: "future_signal" } as unknown as (typeof rows)[number];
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
    const late = measurements({ ...market, issuer: { ...issuer, intraday: [latest] } });
    expect(late.intraday_return_pct).toBeUndefined();
    expect(late.return_pct.value).toBe(5);
    const first = measurements({ ...market, issuer: { ...issuer, intraday: [opening] } });
    expect(first.intraday_return_pct).toMatchObject({ value: 0, evidenceIds: ["open"] });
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
    const self = measurements({ ...market, symbol: "SPY", issuer: market.benchmark! });
    expect(self.spy_return_pct).toBeUndefined();
    expect(self.relative_to_spy_pp).toBeUndefined();
  });
});
