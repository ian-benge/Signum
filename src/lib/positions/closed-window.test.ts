import { describe, expect, it } from "vitest";
import {
  closedLotChicagoDate,
  filterLotsForDeskView,
  isClosedWithinLookback,
  positionNameKey,
} from "./closed-window";
import type { PositionRecord } from "./types";

const NOW = new Date("2026-08-25T18:00:00.000Z");

function lot(
  extra: Partial<PositionRecord> & Pick<PositionRecord, "id" | "ticker" | "status">,
): PositionRecord {
  const closed = extra.status === "closed";
  return {
    firmId: "firm-1",
    assetType: "equity",
    side: "long",
    quantity: 10,
    multiplier: 1,
    entryPrice: 100,
    entryDate: "2026-01-02",
    currency: "USD",
    strategy: null,
    notes: null,
    closePrice: closed ? 110 : null,
    closeDate: closed ? "2026-08-01" : null,
    closedAt: closed ? "2026-08-01T15:00:00.000Z" : null,
    createdBy: "user-1",
    bookId: "book-1",
    createdAt: "2026-01-02T14:00:00.000Z",
    updatedAt: "2026-01-02T14:00:00.000Z",
    ...extra,
  };
}

describe("closed-window", () => {
  it("keys related fills by ticker and side", () => {
    expect(positionNameKey({ ticker: "nvda", side: "long" })).toBe("NVDA:long");
  });

  it("prefers close_date and falls back to Chicago closed_at", () => {
    expect(
      closedLotChicagoDate({
        closeDate: "2026-07-04",
        closedAt: "2026-07-05T05:00:00.000Z",
      }),
    ).toBe("2026-07-04");
    expect(
      closedLotChicagoDate({
        closeDate: null,
        closedAt: "2026-07-05T05:00:00.000Z",
      }),
    ).toBe("2026-07-05");
  });

  it("treats a close from the prior calendar month as outside the 1m window", () => {
    expect(
      isClosedWithinLookback(
        { closeDate: "2026-07-20", closedAt: "2026-07-20T20:00:00.000Z" },
        NOW,
      ),
    ).toBe(false);
    expect(
      isClosedWithinLookback(
        { closeDate: "2026-07-25", closedAt: "2026-07-25T20:00:00.000Z" },
        NOW,
      ),
    ).toBe(true);
  });

  it("keeps every open lot and last-month closes", () => {
    const rows = filterLotsForDeskView(
      [
        lot({ id: "open-old", ticker: "AAPL", status: "open", entryDate: "2025-01-01" }),
        lot({
          id: "closed-recent",
          ticker: "MSFT",
          status: "closed",
          closeDate: "2026-08-10",
          closedAt: "2026-08-10T15:00:00.000Z",
        }),
        lot({
          id: "closed-old",
          ticker: "MSFT",
          status: "closed",
          closeDate: "2026-06-01",
          closedAt: "2026-06-01T15:00:00.000Z",
        }),
      ],
      { now: NOW },
    );
    expect(rows.map((row) => row.id)).toEqual(["open-old", "closed-recent"]);
  });

  it("keeps older closed fills that share a name with a still-open lot", () => {
    const rows = filterLotsForDeskView(
      [
        lot({ id: "open-nvda", ticker: "NVDA", status: "open" }),
        lot({
          id: "old-nvda-fill",
          ticker: "NVDA",
          status: "closed",
          closeDate: "2026-01-15",
          closedAt: "2026-01-15T15:00:00.000Z",
        }),
        lot({
          id: "old-other",
          ticker: "AMD",
          status: "closed",
          closeDate: "2026-01-15",
          closedAt: "2026-01-15T15:00:00.000Z",
        }),
      ],
      { now: NOW },
    );
    expect(rows.map((row) => row.id).sort()).toEqual(["old-nvda-fill", "open-nvda"]);
  });

  it("omits unrelated past closes when includePastClosed is false", () => {
    const rows = filterLotsForDeskView(
      [
        lot({ id: "open-nvda", ticker: "NVDA", status: "open" }),
        lot({
          id: "recent-msft",
          ticker: "MSFT",
          status: "closed",
          closeDate: "2026-08-10",
          closedAt: "2026-08-10T15:00:00.000Z",
        }),
        lot({
          id: "old-nvda-fill",
          ticker: "NVDA",
          status: "closed",
          closeDate: "2026-01-15",
          closedAt: "2026-01-15T15:00:00.000Z",
        }),
      ],
      { includePastClosed: false, now: NOW },
    );
    expect(rows.map((row) => row.id).sort()).toEqual(["old-nvda-fill", "open-nvda"]);
  });
});
