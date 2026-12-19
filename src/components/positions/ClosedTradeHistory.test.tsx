/** @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ClosedTradeHistory } from "./ClosedTradeHistory";
import { PositionsMetricsStrip } from "./PositionsSummary";
import { PositionsPrivacyProvider } from "./privacy-context";
import { emptyPositionsSnapshot } from "@/lib/positions/assemble";
import { buildBookLedger } from "@/lib/positions/book-ledger";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

it("keeps the snapshot, saved P&L chart, and trade query on the same book window", async () => {
  const snapshot = emptyPositionsSnapshot(null, {
    viewerId: "viewer",
    ownerId: "viewer",
    bookId: "book",
  });
  const lot = {
    closedAt: null,
    side: "long" as const,
    assetType: "equity" as const,
    quantity: 1,
    multiplier: 1,
    entryPrice: 400,
    fees: 0,
  };
  const through = "2026-12-15";
  const ledger = buildBookLedger([
    { ...lot, closeDate: "2019-12-01", closePrice: 500 },
    { ...lot, closeDate: "2026-01-12", closePrice: 460 },
    { ...lot, closeDate: "2026-12-04", closePrice: 430 },
    { ...lot, closeDate: "2026-12-10", closePrice: 380, fees: 1 },
  ], 5, through);
  const fetchHistory = vi.fn(async () => Response.json({ total: 0, trades: [] }));
  vi.stubGlobal("fetch", fetchHistory);
  render(
    <PositionsPrivacyProvider>
      <PositionsMetricsStrip
        snapshot={snapshot}
        bookLedger={{ kind: "ready", ledger }}
      />
      <ClosedTradeHistory bookId="book" through={through} />
    </PositionsPrivacyProvider>,
  );
  async function expectDates(from?: string) {
    await waitFor(() => expect(fetchHistory).toHaveBeenLastCalledWith(
      `/api/positions/closed-history?book=book&page=1${from ? `&from=${from}` : ""}&through=${through}`,
      expect.objectContaining({ cache: "no-store" }),
    ));
  }
  const quality = within(screen.getByRole("region", { name: "Closed-book quality" }));
  expect(quality.getByText("1W P&L").parentElement?.textContent).toContain("−$21.00");
  expect(quality.getByText("1M P&L").parentElement?.textContent).toContain("+$9.00");
  fireEvent.click(screen.getByRole("button", { name: "1W" }));
  await expectDates("2026-12-08");
  expect(screen.getByRole("img", { name: /1W cumulative realized P&L.*ending at −\$21\.00/ })).toBeTruthy();
  expect(quality.getByText("0%")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "1M" }));
  await expectDates("2026-11-15");
  expect(screen.getByRole("img", { name: /1M cumulative realized P&L.*ending at \+\$9\.00/ })).toBeTruthy();
  expect(quality.getByText("50%")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "YTD" }));
  await expectDates("2026-01-01");
  expect(screen.getByText("P&L (YTD)").parentElement?.textContent).toContain("+$69.00");
  expect(screen.getByRole("img", { name: /YTD cumulative realized P&L.*ending at \+\$69\.00/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Max" }));
  await expectDates();
  expect(screen.getByText("Total P&L (with fees)").parentElement?.textContent).toContain("+$164.00");
  expect(screen.getByRole("img", { name: /Max cumulative realized P&L.*ending at \+\$169\.00/ })).toBeTruthy();
  await screen.findByText("No saved closed trades match these dates.");
});

it("loads custom dates five years back and resets to the book window", async () => {
  const fetchHistory = vi.fn(async (url: string) =>
    Response.json(
      url.includes("from=2021-12-15")
        ? {
            total: 1,
            trades: [
              {
                id: "older-close",
                ticker: "AAPL",
                side: "long",
                quantity: 2,
                entryDate: "2021-12-16",
                closeDate: "2021-12-20",
                realizedPnl: 8,
                currency: "USD",
                imported: true,
              },
            ],
          }
        : { total: 0, trades: [] },
    ),
  );
  vi.stubGlobal("fetch", fetchHistory);
  render(
    <PositionsPrivacyProvider>
      <ClosedTradeHistory bookId="schwab-book" through="2026-12-15" />
    </PositionsPrivacyProvider>,
  );
  await screen.findByText("No saved closed trades match these dates.");
  fireEvent.change(screen.getByLabelText("Closed from"), {
    target: { value: "2021-12-15" },
  });
  fireEvent.change(screen.getByLabelText("Closed through"), {
    target: { value: "2021-12-31" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply dates" }));
  expect(await screen.findByText("2021-12-20")).toBeTruthy();
  expect(screen.getByText("Broker sync")).toBeTruthy();
  expect(fetchHistory).toHaveBeenLastCalledWith(
    "/api/positions/closed-history?book=schwab-book&page=1&from=2021-12-15&through=2021-12-31",
    expect.objectContaining({ cache: "no-store" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Reset to book window" }));
  await screen.findByText("No saved closed trades match these dates.");
});
