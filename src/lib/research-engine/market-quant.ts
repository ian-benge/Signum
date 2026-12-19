import { createHash } from "node:crypto";
import { z } from "zod";
import { sma } from "@/lib/charts/indicators";
import { absoluteChange, percentChange } from "@/lib/domain/market-math";
import { relativeVolume } from "@/lib/scanner/math";
import { nyWallClock } from "@/lib/scanner/session";
import { realizedVolPercent } from "@/lib/watchlists/analytics";
import { marketMarks, type MarketBar, type MarketEvidence } from "./market";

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
] as const;

const utc = z.iso.datetime({ precision: 3 });
export const MarketMeasurementSchema = z.strictObject({
  id: z.string().regex(/^quant-[a-f0-9]{16}$/),
  kind: z.enum(marketKinds),
  value: z.number().finite(),
  evidenceIds: z.array(z.string().min(1)).min(1),
  unit: z.enum(["percent", "USD", "percentage_points", "shares", "multiple"]),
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
      endAt: bars.at(-1)!.endAt,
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
    const base = daily.at(-(sessions + 1));
    if (base) {
      add(
        `return_${sessions}_session_pct`,
        percentChange(last.close, base.close),
        "percent",
        `Close-to-close price return over ${sessions} completed trading sessions.`,
        [base, last],
      );
    }
  }

  add(
    "volume_shares",
    last.volume,
    "shares",
    "Reported feed volume for the latest completed regular session.",
    [last],
    last.startAt,
  );
  if (fullSession(last) && last.volume != null) {
    const prior = daily.slice(0, -1).filter(fullSession).slice(-20);
    if (prior.length === 20) {
      const baseline = sma(
        prior.map((bar) => bar.volume),
        20,
      ).at(-1);
      add(
        "relative_volume_20_session",
        relativeVolume(last.volume, baseline),
        "multiple",
        "Full-session volume divided by mean volume of the preceding 20 full-length sessions on this feed.",
        [...prior, last],
        prior[0].startAt,
      );
    }
  }

  if (daily.length >= 20) {
    const window = daily.slice(-20);
    add(
      "sma_20_session_usd",
      sma(
        window.map((bar) => bar.close),
        20,
      ).at(-1),
      "USD",
      "Arithmetic mean of the last 20 completed regular closes.",
      window,
    );
  }
  // The shared estimator accepts shorter histories. Require all 21 returns
  // before describing this measurement as a 21-session volatility.
  if (daily.length >= 22) {
    const window = daily.slice(-22);
    const closes = window.map((bar) => ({ date: bar.endAt.slice(0, 10), close: bar.close }));
    add(
      "realized_volatility_21_session_pct",
      realizedVolPercent(closes, 21),
      "percent",
      "Sample standard deviation of 21 daily log returns annualized by √252, in percent rounded to two decimals.",
      window,
    );
  }
  return observations;
}
