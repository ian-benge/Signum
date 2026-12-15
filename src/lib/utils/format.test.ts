import { describe, expect, it } from "vitest";
import {
  formatCompactCurrency,
  formatCurrency,
  formatMarketDateTime,
  formatMarketTime,
  formatPrice,
  formatQuantity,
  formatSignedCurrency,
  formatVolume,
} from "./format";

describe("shared financial formatting", () => {
  it("uses explicit compact precision for hydration without changing money precision", () => {
    expect(formatCompactCurrency(580_000_000_000)).toBe("$580B");
    expect(formatCompactCurrency(350_000)).toBe("$350K");
    expect(formatSignedCurrency(-350_520, { compact: true })).toBe("−$350.5K");
    expect(formatCompactCurrency(9999.5)).toBe("$9,999.50");
    expect(formatCurrency(350_000)).toBe("$350,000.00");
    expect(formatCurrency(null)).toBe("—");
    expect(formatPrice(NaN)).toBe("—");
  });

  it("keeps units and decimal precision separate across repeated calls", () => {
    expect(formatPrice(1.2345, "UUP")).toBe("1.235");
    expect(formatPrice(0.0123)).toBe("0.0123");
    expect(formatQuantity(1.2)).toBe("1.20");
    expect(formatPrice(1250, "BTC-USD")).toBe("1,250");
    expect(formatVolume(1_200_000)).toBe("1.2M");
    expect(formatVolume(12_100)).toBe("12K");
  });

  it("separates Chicago date, clock and seconds options across daylight saving", () => {
    const winter = "2026-12-14T18:00:01Z";
    expect(formatMarketTime(winter, true)).toBe("12:00:01 p.m. CT");
    expect(formatMarketDateTime(winter)).toBe("Dec 14, 2026, 12:00 p.m. CT");
    expect(formatMarketTime("2026-06-14T18:00:01Z")).toBe("1:00 p.m. CT");
    expect(formatMarketTime("invalid")).toBe("—");
  });
});
