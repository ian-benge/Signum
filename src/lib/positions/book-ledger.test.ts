import { describe, expect, it } from "vitest";
import {
  buildBookLedger,
  bookWindowStart,
  realizedLedgerSeries,
} from "./book-ledger";
import { emptySummary } from "./math";
import { bookPnlForWindow } from "./value-privacy";

describe("saved book ledger", () => {
  it("uses calendar month boundaries and leaves Max open-ended", () => {
    expect(bookWindowStart("1m", "2028-03-31")).toBe("2028-02-29");
    expect(bookWindowStart("max", "2028-03-31")).toBeUndefined();
  });

  it("includes January in YTD and prior years, open P&L and account fees only in Max", () => {
    const lot = {
      closedAt: null,
      quantity: 1,
      multiplier: 1,
      side: "long" as const,
      assetType: "equity" as const,
      entryPrice: 100,
    };
    const ledger = buildBookLedger(
      [
        { ...lot, closeDate: "2025-12-31", closePrice: 175, fees: 2 },
        { ...lot, closeDate: "2026-01-07", closePrice: 160, fees: 3 },
        {
          ...lot,
          closeDate: "2026-12-10",
          side: "short",
          closePrice: 90,
          fees: 1,
        },
      ],
      4,
      "2026-12-15",
    );
    const snapshot = {
      asOf: "2026-12-15T16:00:00Z",
      series: [],
      summary: {
        ...emptySummary(),
        openCount: 1,
        unrealizedPnl: 15,
        accountValue: 1000,
        totalPnl: 24,
      },
    };
    expect(bookPnlForWindow(snapshot, "ytd", ledger)).toMatchObject({
      beforeFees: 70,
      afterFees: 66,
      percent: 33,
      percentBase: "cost",
    });
    expect(bookPnlForWindow(snapshot, "max", ledger)).toMatchObject({
      beforeFees: 160,
      afterFees: 150,
      percent: 15,
      percentBase: "nav",
    });
    expect(bookPnlForWindow(snapshot, "1m", ledger).afterFees).toBe(9);
    expect(
      realizedLedgerSeries(ledger, "ytd").map((point) => [
        point.date,
        point.cumulativePnl,
      ]),
    ).toEqual([
      ["2026-01-07", 57],
      ["2026-12-10", 66],
    ]);
  });
});
