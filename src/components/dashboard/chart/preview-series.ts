import { fromZonedTime } from "date-fns-tz";
import type { NormalizedBar } from "@/lib/providers/types";
import {
  CHICAGO_TZ,
  chicagoDateString,
  isUsEquityTradingDay,
} from "@/lib/scheduling/chicago-schedule";
import { isNyseEarlyCloseDay } from "@/lib/scheduling/nyse-early-close";

type Print = { time: number; price: number };
export type PreviewSeries = {
  points: Print[];
  regularOpen: number;
  openingPrice: number | null;
  low: number;
  high: number;
  volume: number | null;
};

/** Pick one dated session even over a weekend or before today's first print.
 * Providers disagree about session flags, so use the exchange calendar. */
export function previewSeries(
  symbol: string,
  bars: NormalizedBar[],
  now = Date.now(),
): PreviewSeries | null {
  const prints = new Map<number, NormalizedBar>();
  for (const bar of bars) {
    if (bar.interval !== "5m" || bar.ticker.toUpperCase() !== symbol) continue;
    const time = Date.parse(bar.barStart);
    if (
      time <= now &&
      bar.close != null &&
      Number.isFinite(bar.close) &&
      bar.close > 0
    ) {
      prints.set(time, bar);
    }
  }
  const times = [...prints.keys()].sort((a, b) => b - a);
  const points: Print[] = [];
  let midnight = Infinity;
  let regularOpen = 0;
  let close = 0;
  let low = Infinity;
  let high = -Infinity;
  let volume = 0;
  let hasVolume = true;
  const minute = 60_000;
  for (const time of times) {
    if (time < midnight) {
      if (points.length) break;
      const date = new Date(time);
      const key = chicagoDateString(date);
      midnight = fromZonedTime(`${key}T00:00:00`, CHICAGO_TZ).getTime();
      regularOpen = midnight + 510 * minute;
      const closeHour = isNyseEarlyCloseDay(key) ? 12 : 15;
      close = isUsEquityTradingDay(date)
        ? midnight + closeHour * 60 * minute
        : 0;
    }
    if (time >= midnight + 180 * minute && time < close) {
      const bar = prints.get(time)!;
      const price = bar.close!;
      low = Math.min(low, bar.low ?? price);
      high = Math.max(high, bar.high ?? price);
      if (bar.volume == null) hasVolume = false;
      else volume += bar.volume;
      points.push({ time, price });
    }
  }
  return points.length
    ? {
        points: points.reverse(),
        regularOpen,
        openingPrice:
          points.at(-1)!.time >= regularOpen
            ? (prints.get(regularOpen)?.open ?? null)
            : null,
        low,
        high,
        volume: hasVolume ? volume : null,
      }
    : null;
}
