import { createHash } from "node:crypto";
import { z } from "zod";
import { rsi, sma } from "@/lib/charts/indicators";
import { absoluteChange, percentChange } from "@/lib/domain/market-math";
import { relativeVolume } from "@/lib/scanner/math";
import { nyWallClock, scannerSessionBounds } from "@/lib/scanner/session";
import { realizedVolPercent } from "@/lib/watchlists/analytics";
import { marketMarks, type MarketBar, type MarketEvidence } from "./market";
import { massiveOvernightStart } from "./market-source";

export const marketKinds = [
  "return_pct",
  "change_usd",
  "intraday_return_pct",
  "return_5_session_pct",
  "return_21_session_pct",
  "spy_return_pct",
  "relative_to_spy_pp",
  "volume_shares",
  "relative_volume_20_session",
  "realized_volatility_21_session_pct",
  "sma_20_session_usd",
  "close_vs_sma_20_session_pct",
  "drawdown_20_session_pct",
  "up_sessions_10_pct",
  "rsi_14",
  "realized_volatility_5_session_pct",
  "relative_volume_5_vs_20_session",
  "relative_to_spy_5_session_pp",
  "relative_to_spy_21_session_pp",
  "spy_correlation_21_session",
  "spy_beta_21_session",
] as const;

const utc = z.iso.datetime({ precision: 3 });
export const MarketMeasurementSchema = z.strictObject({
  id: z.string().regex(/^quant-[a-f0-9]{16}$/),
  kind: z.enum(marketKinds),
  value: z.number().finite(),
  evidenceIds: z.array(z.string().min(1)).min(1),
  unit: z.enum([
    "percent",
    "USD",
    "percentage_points",
    "shares",
    "multiple",
    "index_points",
    "coefficient",
  ]),
  startAt: utc,
  endAt: utc,
  method: z.string().min(1),
  limitations: z.array(z.string()),
});
export type MarketMeasurement = z.infer<typeof MarketMeasurementSchema>;

function aligned(issuer: MarketBar, spy: MarketBar) {
  return (
    spy.symbol === "SPY" &&
    spy.provider === issuer.provider &&
    spy.feed === issuer.feed &&
    spy.adjustment === issuer.adjustment &&
    spy.currency === issuer.currency &&
    spy.interval === issuer.interval &&
    spy.startAt === issuer.startAt &&
    spy.endAt === issuer.endAt
  );
}

function fullSession(bar: MarketBar) {
  return Date.parse(bar.endAt) - Date.parse(bar.startAt) === 390 * 60_000;
}

// Massive's daily OHLC uses regular prices, while volume also counts
// extended trading. Do not mix 16-hour and 23-hour days in a baseline.
// https://massive.com/knowledge-base/article/how-does-massive-create-the-open-high-low-close-volume-aggregate-bars
function includesOvernight(bar: MarketBar) {
  return bar.provider === "massive" && bar.endAt.slice(0, 10) >= massiveOvernightStart;
}

function volumeStart(bar: MarketBar) {
  if (bar.provider !== "massive") return bar.startAt;
  return includesOvernight(bar)
    ? bar.providerTimestamp
    : nyWallClock(new Date(bar.endAt), "0400").toISOString();
}

// Both series use the same 21 paired, close-to-close arithmetic returns.
// The sample covariance and variance denominators cancel in these ratios.
function benchmarkCoefficients(issuer: readonly MarketBar[], benchmark: readonly MarketBar[]) {
  function centered(bars: readonly MarketBar[]) {
    const returns = bars.slice(1).map((bar, i) => bar.close / bars[i].close - 1);
    const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
    return returns.map((value) => value - mean);
  }
  const x = centered(benchmark);
  const y = centered(issuer);
  const dot = (a: number[], b: number[]) => a.reduce((sum, n, i) => sum + n * b[i], 0);
  const xx = dot(x, x);
  const yy = dot(y, y);
  const xy = dot(x, y);
  // A constant compounded return can still have floating-point noise.
  const floor = x.length * (16 * Number.EPSILON) ** 2;
  if (xx <= floor) return { beta: null, correlation: null };
  if (yy <= floor) return { beta: 0, correlation: null };
  return {
    beta: xy / xx,
    correlation: Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy))),
  };
}

// The adapter supplies consecutive, completed daily sessions and any eligible
// five-minute bars for the active session. Intraday prints can have gaps.
export function marketMeasurements(market: MarketEvidence): MarketMeasurement[] {
  const { issuer, benchmark } = market;
  const { daily, intraday } = issuer;
  const { previous, latest } = marketMarks(market, issuer);
  const observations: MarketMeasurement[] = [];
  function add(
    kind: MarketMeasurement["kind"],
    value: number | null | undefined,
    unit: MarketMeasurement["unit"],
    method: string,
    bars: readonly MarketBar[],
    startAt = bars[0].endAt,
    endAt = bars.at(-1)!.endAt,
  ) {
    if (value == null || !Number.isFinite(value)) return;
    // Keep model citations compact while retaining every input on the observation.
    const evidenceIds = bars.map((bar) => bar.id);
    const digest = createHash("sha256")
      .update(JSON.stringify([kind, value, evidenceIds]))
      .digest("hex")
      .slice(0, 16);
    observations.push({
      id: `quant-${digest}`,
      kind,
      value,
      unit,
      method,
      startAt,
      endAt,
      evidenceIds,
      limitations: [...market.limitations],
    });
  }

  if (previous && latest) {
    const change = percentChange(latest.close, previous.close);
    add(
      "return_pct",
      change,
      "percent",
      "Price return from the preceding regular close to the latest completed regular bar close.",
      [previous, latest],
    );
    add(
      "change_usd",
      absoluteChange(latest.close, previous.close),
      "USD",
      "Latest completed regular bar close minus the preceding regular close.",
      [previous, latest],
    );

    if (market.symbol !== "SPY" && benchmark) {
      const spy = marketMarks(market, benchmark);
      if (
        spy.previous &&
        spy.latest &&
        aligned(previous, spy.previous) &&
        aligned(latest, spy.latest)
      ) {
        const spyChange = percentChange(spy.latest.close, spy.previous.close);
        add(
          "spy_return_pct",
          spyChange,
          "percent",
          "SPY price return over the issuer's exact close-to-mark window.",
          [spy.previous, spy.latest],
        );
        if (change != null && spyChange != null) {
          add(
            "relative_to_spy_pp",
            change - spyChange,
            "percentage_points",
            "Issuer price return minus SPY price return over the same window.",
            [previous, latest, spy.previous, spy.latest],
          );
        }
      }
    }
  }

  const opening = latest?.interval === "5m" ? intraday[0] : latest;
  if (
    opening &&
    latest &&
    opening.startAt === nyWallClock(new Date(latest.endAt), "0930").toISOString()
  ) {
    add(
      "intraday_return_pct",
      percentChange(latest.close, opening.open),
      "percent",
      "Regular session open to the latest completed bar close in that session.",
      opening.id === latest.id ? [latest] : [opening, latest],
      opening.startAt,
    );
  }

  const last = daily.at(-1);
  if (!last) return observations;
  for (const sessions of [5, 21] as const) {
    const window = daily.slice(-(sessions + 1));
    if (window.length !== sessions + 1) continue;
    const change = percentChange(last.close, window[0].close);
    add(
      `return_${sessions}_session_pct`,
      change,
      "percent",
      `Close-to-close price return over ${sessions} completed trading sessions.`,
      window,
    );
    if (market.symbol === "SPY" || !benchmark || change == null) continue;
    const spy = benchmark.daily.slice(-window.length);
    if (spy.length !== window.length || !window.every((bar, i) => aligned(bar, spy[i]))) continue;
    const spyChange = percentChange(spy.at(-1)!.close, spy[0].close);
    if (spyChange == null) continue;
    const paired = [...window, ...spy];
    add(
      `relative_to_spy_${sessions}_session_pp`,
      change - spyChange,
      "percentage_points",
      `Issuer minus SPY close-to-close return over ${sessions} aligned trading sessions.`,
      paired,
    );
    if (sessions === 21) {
      const { correlation, beta } = benchmarkCoefficients(window, spy);
      add(
        "spy_correlation_21_session",
        correlation,
        "coefficient",
        "Pearson correlation of 21 paired daily simple returns for the issuer and SPY.",
        paired,
      );
      add(
        "spy_beta_21_session",
        beta,
        "coefficient",
        "Covariance of issuer and SPY daily simple returns divided by SPY simple-return variance over 21 paired sessions. The beta identity uses simple-return standard deviations, unlike the log-return volatility shown separately.",
        paired,
      );
    }
  }

  const volumeEnd =
    last.provider === "massive"
      ? nyWallClock(
          new Date(last.endAt),
          scannerSessionBounds(new Date(last.endAt)).afterHoursCloseHm,
        ).toISOString()
      : last.endAt;
  add(
    "volume_shares",
    last.volume,
    "shares",
    last.provider === "massive"
      ? "Reported daily volume includes extended trading" +
          (includesOvernight(last) ? " and the overnight session." : ".")
      : last.provider === "kaggle"
        ? "Latest archived daily volume. Venue coverage, trading hours and volume adjustments are unverified."
        : "Reported feed volume for the latest completed regular session.",
    [last],
    volumeStart(last),
    volumeEnd,
  );
  if (fullSession(last) && last.volume != null) {
    const full = daily.filter(
      (bar) => fullSession(bar) && includesOvernight(bar) === includesOvernight(last),
    );
    const prior = full.slice(-21, -1);
    if (prior.length === 20) {
      const baseline = sma(
        prior.map((bar) => bar.volume),
        20,
      ).at(-1);
      add(
        "relative_volume_20_session",
        relativeVolume(last.volume, baseline),
        "multiple",
        "Daily volume divided by mean volume of the preceding 20 full-length trading days on this feed. Daily coverage is source-specific.",
        [...prior, last],
        volumeStart(prior[0]),
        volumeEnd,
      );
    }
    if (full.length >= 25) {
      const window = full.slice(-25);
      const volumes = window.map((bar) => bar.volume);
      const recent = sma(volumes.slice(-5), 5).at(-1);
      const baseline = sma(volumes.slice(0, 20), 20).at(-1);
      add(
        "relative_volume_5_vs_20_session",
        relativeVolume(recent, baseline),
        "multiple",
        "Mean feed volume in the last 5 full-length sessions divided by the preceding 20 full-length sessions' mean. Windows do not overlap.",
        window,
        volumeStart(window[0]),
        volumeEnd,
      );
    }
  }

  if (daily.length >= 20) {
    const window = daily.slice(-20);
    const closes = window.map((bar) => bar.close);
    const average = sma(closes, 20).at(-1);
    add(
      "sma_20_session_usd",
      average,
      "USD",
      "Arithmetic mean of the last 20 completed regular closes.",
      window,
    );
    add(
      "close_vs_sma_20_session_pct",
      percentChange(last.close, average),
      "percent",
      "Latest completed close relative to the arithmetic mean of the last 20 closes, including the latest.",
      window,
    );
    add(
      "drawdown_20_session_pct",
      percentChange(last.close, Math.max(...closes)),
      "percent",
      "Current drawdown from the highest of the last 20 completed closes, including the latest. Zero at a closing high.",
      window,
    );
  }
  if (daily.length >= 11) {
    const window = daily.slice(-11);
    const up = window.slice(1).filter((bar, i) => bar.close > window[i].close).length;
    add(
      "up_sessions_10_pct",
      (up / 10) * 100,
      "percent",
      "Percentage of the last 10 close-to-close moves strictly above zero. Flat sessions count in the denominator.",
      window,
    );
  }
  if (daily.length >= 15) {
    const closes = daily.map((bar) => bar.close);
    // The chart helper returns 100 even for zero gains AND zero losses.
    // That is undefined for research, so omit the flat-series observation.
    if (closes.some((close) => close !== closes[0]))
      add(
        "rsi_14",
        rsi(closes, 14).at(-1),
        "index_points",
        "Wilder RSI on a 0–100 scale. Seed mean gains and losses with the first 14 close changes in the cited history, then smooth each with weight 1/14.",
        daily,
      );
  }
  // The shared estimator accepts shorter histories. Require all 21 returns
  // before describing this measurement as a 21-session volatility.
  for (const sessions of [21, 5] as const) {
    if (daily.length < sessions + 1) continue;
    const window = daily.slice(-(sessions + 1));
    const closes = window.map((bar) => ({
      date: bar.endAt.slice(0, 10),
      close: bar.close,
    }));
    add(
      `realized_volatility_${sessions}_session_pct`,
      realizedVolPercent(closes, sessions),
      "percent",
      `Sample standard deviation of ${sessions} daily log returns annualized by √252, in percent rounded to two decimals.`,
      window,
    );
  }
  return observations;
}
