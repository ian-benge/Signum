import { describe, expect, it } from "vitest";
import type { NormalizedBar } from "@/lib/providers/types";
import { previewSeries } from "./preview-series";

function bar(stamp: string, close: number, ticker = "IWM") {
  return {
    barStart: stamp + ":00Z",
    interval: "5m",
    ticker,
    close,
  } as NormalizedBar;
}

describe("five-minute chart preview", () => {
  it("uses only the latest pre-market and regular prints, in time order", () => {
    const series = previewSeries(
      "IWM",
      [
        bar("2026-12-17T20:55", 90),
        bar("2026-12-18T08:55", 95),
        bar("2026-12-18T14:30", 101),
        bar("2026-12-18T09:00", 100),
        bar("2026-12-18T14:30", 102),
        bar("2026-12-18T14:35", 50, "QQQ"),
        bar("2026-12-18T14:40", NaN),
        bar("2026-12-18T20:55", 105),
        bar("2026-12-18T21:00", 110),
        bar("2026-12-19T15:00", 120),
      ],
      Date.parse("2026-12-20T12:00Z"),
    );
    expect(series?.points.map((p) => p.price)).toEqual([100, 102, 105]);
    expect(series?.regularOpen).toBe(Date.parse("2026-12-18T14:30:00Z"));
    expect(series).toMatchObject({ low: 100, high: 105, volume: null });
  });

  it("uses today's thin pre-market in daylight time without adding yesterday or future bars", () => {
    const series = previewSeries(
      "IWM",
      [
        bar("2026-07-06T19:55", 101),
        bar("2026-07-07T08:00", 102),
        bar("2026-07-07T13:30", 103),
      ],
      Date.parse("2026-07-07T09:00Z"),
    );
    expect(series?.points.map((p) => p.price)).toEqual([102]);
    expect(series?.regularOpen).toBe(Date.parse("2026-07-07T13:30Z"));
  });

  it("honors holiday and early-close boundaries, without inventing prices", () => {
    const now = Date.parse("2026-12-26T00:00Z");
    const bars = [bar("2026-12-24T18:00", 90), bar("2026-12-25T14:30", 100)];
    expect(previewSeries("IWM", bars, now)).toBeNull();
    expect(
      previewSeries("IWM", [...bars, bar("2026-12-24T17:55", 80)], now)?.points,
    ).toEqual([{ time: Date.parse("2026-12-24T17:55Z"), price: 80 }]);
  });
});
