/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MaterialMoversPanel } from "./MaterialMoversPanel";
import { rankHeatmapMovers } from "@/lib/dashboard/heatmap-movers";
import { fixtureSectorRecords } from "@/lib/fixtures/watchlists";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("shows six on each side using unique heatmap members and market ETFs, including small moves", () => {
  const quotes = Array.from({ length: 15 }, (_, i) => ({
    ticker: "A" + i,
    last: 25,
    changePercent: (i - 7) / 100,
  }));
  const group = {
    ...fixtureSectorRecords()[0],
    symbols: quotes.map((q) => q.ticker),
  };
  const movers = rankHeatmapMovers(
    [group, { ...group, name: "Second group" }],
    [
      ...quotes,
      { ticker: "OUT", last: 100, changePercent: 30 },
      { ticker: "XLK", last: 100, changePercent: 2 },
    ],
  );
  const select = vi.fn();
  render(<MaterialMoversPanel movers={movers} onSelectSymbol={select} />);
  expect(
    screen
      .getAllByRole("button", { name: /^Select / })
      .map((row) => row.getAttribute("data-chart-symbol")),
  ).toEqual([
    "XLK",
    "A14",
    "A13",
    "A12",
    "A11",
    "A10",
    "A0",
    "A1",
    "A2",
    "A3",
    "A4",
    "A5",
  ]);
  const button = screen.getByRole("button", { name: "Select A14" });
  expect(button.getAttribute("data-chart-symbol")).toBe("A14");
  expect(button.textContent).toContain("+0.07%");
  fireEvent.click(button);
  expect(select).toHaveBeenCalledWith("A14");
});

it("expands by ten ranked rows repeatedly and returns to six per side", () => {
  const quotes = [
    ...Array.from({ length: 28 }, (_, i) => ({
      ticker: "UP" + i,
      last: 20,
      changePercent: i + 1,
    })),
    ...Array.from({ length: 7 }, (_, i) => ({
      ticker: "DOWN" + i,
      last: 20,
      changePercent: -(i + 1),
    })),
  ];
  const group = {
    ...fixtureSectorRecords()[0],
    symbols: quotes.map((row) => row.ticker),
  };
  const movers = rankHeatmapMovers([group], quotes);
  render(<MaterialMoversPanel movers={movers} onSelectSymbol={vi.fn()} />);

  fireEvent.click(screen.getByRole("button", { name: "Expand by 10" }));
  expect(screen.getAllByRole("button", { name: /^Select / })).toHaveLength(22);
  expect(screen.getByRole("button", { name: "Select UP13" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Select DOWN0" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Expand by 10" }));
  expect(screen.getAllByRole("button", { name: /^Select / })).toHaveLength(32);
  fireEvent.click(screen.getByRole("button", { name: "Expand by 3" }));
  expect(screen.getAllByRole("button", { name: /^Select / })).toHaveLength(35);
  expect(screen.queryByRole("button", { name: /^Expand by / })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Minimize" }));
  expect(screen.getAllByRole("button", { name: /^Select / })).toHaveLength(12);
  expect(screen.getByRole("button", { name: "Expand by 10" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Minimize" })).toBeNull();
});

it("switches to Nasdaq on demand and filters listed stocks even without a daily move", async () => {
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const nasdaq = {
    gainers: [
      { ticker: "NVDA", last: 150, changePercent: 4, groups: ["NVIDIA"] },
    ],
    losers: [],
    other: [
      { ticker: "NEW", last: 20, changePercent: null, groups: ["New Company"] },
    ],
    priced: 1,
    total: 2,
  };
  const fetcher = vi.fn().mockResolvedValue(Response.json(nasdaq));
  vi.stubGlobal("fetch", fetcher);
  const movers = {
    gainers: [
      { ticker: "XLF", last: 50, changePercent: 2, groups: ["Market ETFs"] },
    ],
    losers: [],
    priced: 1,
    total: 1,
  };
  render(<MaterialMoversPanel movers={movers} onSelectSymbol={vi.fn()} />);
  expect(screen.getByRole("button", { name: "Select XLF" })).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Nasdaq" }));
  await screen.findByRole("button", { name: "Select NVDA" });
  expect(fetcher).toHaveBeenCalledWith(
    "/api/dashboard/movers",
    expect.anything(),
  );
  expect(screen.queryByRole("button", { name: "Select XLF" })).toBeNull();
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "new company" },
  });
  expect(screen.getByText("No daily quote")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Select NVDA" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Heatmap" }));
  expect(screen.getByRole("button", { name: "Select XLF" })).toBeTruthy();
});
