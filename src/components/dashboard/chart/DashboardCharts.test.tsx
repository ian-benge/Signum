/** @vitest-environment jsdom */

import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DashboardCharts } from "./DashboardCharts";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-18T16:00:00Z"));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function dashboard(
  quoteForPreview?: Parameters<typeof DashboardCharts>[0]["quoteForPreview"],
) {
  const select = vi.fn();
  render(
    <DashboardCharts
      mode="provider"
      asOf="2026-12-18T16:00:00Z"
      coverageLabel="IEX"
      quoteForPreview={quoteForPreview}
    >
      <button data-chart-symbol="IWM" onClick={select}>
        <span>IWM</span>
      </button>
      <button data-chart-symbol="QQQ">QQQ</button>
    </DashboardCharts>,
  );
  return select;
}

function response(ticker: string) {
  const bars = ["12:00", "14:30", "14:35"].map((at, i) => ({
    ticker,
    interval: "5m",
    barStart: `2026-12-18T${at}:00Z`,
    close: 200 + i,
  }));
  return Response.json({ bars, latencyClass: "delayed" });
}

async function elapse(ms = 250) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

it("debounces pass-through hovers, preserves clicks, and reuses a recently viewed symbol", async () => {
  const read = vi.spyOn(globalThis, "fetch").mockResolvedValue(response("IWM"));
  const select = dashboard();
  const ticker = screen.getByText("IWM");
  fireEvent.pointerOver(ticker);
  await elapse(100);
  fireEvent.pointerOut(ticker);
  await elapse();
  expect(read).not.toHaveBeenCalled();
  fireEvent.pointerOver(ticker);
  await elapse();
  await elapse();
  const url = new URL(String(read.mock.calls[0]![0]), "http://localhost");
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    symbol: "IWM",
    interval: "5m",
    surface: "derived_charts",
  });
  expect(screen.getByText("Pre-market")).toBeVisible();
  expect(screen.getByText("Regular session")).toBeVisible();
  expect(screen.getByText("+1.00%")).toBeVisible();
  expect(select).not.toHaveBeenCalled();
  fireEvent.pointerOut(ticker);
  fireEvent.pointerOver(screen.getByRole("button", { name: "Expand" }));
  await elapse();
  expect(screen.getByRole("img")).toBeVisible();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("img")).toBeNull();
  fireEvent.pointerOver(ticker);
  await elapse();
  expect(screen.getByRole("img")).toBeVisible();
  expect(read).toHaveBeenCalledTimes(1);
  fireEvent.click(ticker);
  expect(select).toHaveBeenCalledOnce();
});

it("aborts obsolete work and never displays another ticker's slow response", async () => {
  const first = Promise.withResolvers<Response>();
  const read = vi
    .spyOn(globalThis, "fetch")
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(response("QQQ"));
  dashboard();
  fireEvent.pointerOver(screen.getByText("IWM"));
  await elapse();
  fireEvent.pointerOver(screen.getByText("QQQ"));
  await elapse();
  expect(read.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  first.resolve(response("IWM"));
  await elapse();
  expect(screen.getByRole("img", { name: /QQQ 5-minute/ })).toBeVisible();
  expect(screen.queryByLabelText("IWM chart preview")).toBeNull();
  fireEvent.scroll(window);
  expect(screen.queryByRole("img")).toBeNull();
});

it("keeps expansion available when intraday data is empty", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ bars: [] }));
  dashboard();
  fireEvent.pointerOver(screen.getByText("IWM"));
  await elapse();
  await elapse();
  expect(screen.getByRole("status")).toHaveTextContent(
    "No five-minute session data",
  );
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByRole("button", { name: "Expand" })).toBeEnabled();
});

it("shows ticker-matched quote metrics and research links even before bars load", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ bars: [] }));
  const quotes = (symbol: string) => ({
    name: symbol === "IWM" ? "Russell 2000 ETF" : undefined,
    last: symbol === "IWM" ? 203 : undefined,
    changePercent: symbol === "IWM" ? 1.25 : undefined,
    fromOpen: null,
    week: null,
    low: null,
    high: null,
    marketCap: null,
    volume: null,
    relativeVolume: symbol === "IWM" ? 1.6 : null,
  });
  dashboard(quotes);
  fireEvent.pointerOver(screen.getByText("IWM"));
  await elapse();
  expect(screen.getByText("Russell 2000 ETF")).toBeVisible();
  expect(screen.getByText("1.60x")).toBeVisible();
  expect(screen.getByRole("link", { name: "Coverage" })).toHaveAttribute(
    "href",
    "/watchlists?ticker=IWM",
  );
  fireEvent.pointerOver(screen.getByText("QQQ", { selector: "button" }));
  await elapse();
  expect(screen.queryByText("1.60x")).toBeNull();
  expect(screen.getByRole("link", { name: "Why moving" })).toHaveAttribute(
    "href",
    "/news?q=why%20is%20QQQ%20moving%20today",
  );
});
