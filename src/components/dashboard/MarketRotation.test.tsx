/** @vitest-environment jsdom */
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MarketRotation } from "./MarketRotation";
import { buildRotation } from "@/lib/market-data/rotation";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("switches to segment-specific rankings, focuses an ETF and marks the final hour as upcoming", async () => {
  const bar = (time: string, open: number, close: number) => ({
    barStart: "2026-12-18T" + time + ":00Z",
    open,
    close,
  });
  const series = (opening: number, midday: number) => [
    { barStart: "2026-12-01T14:30:00Z", open: 90, close: 91 },
    bar("14:30", 100, 100),
    bar("15:25", opening, opening),
    bar("15:30", opening, midday),
  ];
  const snapshot = buildRotation(
    { SPY: series(100, 100), XLK: series(102, 101), XLE: series(99, 103) },
    new Date("2026-12-18T15:36:00Z"),
  );
  const themes = buildRotation(
    {
      SPY: series(100, 100),
      MU: series(99, 103),
      STX: series(99, 101),
      CRWD: series(104, 99),
      PANW: series(101, 98),
    },
    new Date(snapshot.observedAt),
    [
      { id: "mem", name: "Memory", symbols: ["MU", "STX"] },
      { id: "cyber", name: "Cybersecurity", symbols: ["CRWD", "PANW"] },
    ],
  );
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
    Response.json(String(input).endsWith("?scope=themes") ? themes : snapshot),
  );
  const onSelect = vi.fn();
  const onSelectSector = vi.fn();
  render(
    <MarketRotation
      cells={[]}
      themes={[]}
      spyDay={null}
      asOf={snapshot.observedAt}
      live
      demo={false}
      onSelectSector={onSelectSector}
      onSelectSymbol={onSelect}
    />,
  );
  expect(await screen.findByText(/^Energy leads/)).toBeVisible();
  expect(
    await screen.findByText(/Memory leads.*Cybersecurity trails/),
  ).toBeVisible();
  expect(screen.getByText(/Cybersecurity moved from/)).toBeVisible();
  expect(screen.getByText("2/2")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /Memory.*MU/ }));
  expect(onSelectSector).toHaveBeenCalledWith("mem");
  expect(onSelect).toHaveBeenCalledWith("MU");
  fireEvent.click(screen.getByRole("button", { name: "First hour" }));
  expect(screen.getByText(/Technology leads.*Energy trails/)).toBeVisible();
  expect(screen.getByText(/Cybersecurity leads.*Memory trails/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /Technology XLK/ }));
  expect(onSelect).toHaveBeenCalledWith("XLK");
  fireEvent.click(screen.getByRole("button", { name: "Month" }));
  const etfs = within(
    screen.getByRole("table", { name: "Sector ETFs versus SPY" }),
  );
  const baskets = within(
    screen.getByRole("table", { name: "Theme baskets versus SPY" }),
  );
  expect(etfs.getByText("+14.44%")).toBeVisible();
  expect(baskets.getByText("+13.33%")).toBeVisible();
  expect(baskets.getByRole("columnheader", { name: "Beat SPY" })).toBeVisible();
  expect(baskets.getByText("2/2")).toBeVisible();
  expect(baskets.getByText("2/2").children).toHaveLength(0);
  expect(screen.getByLabelText("SPY return").closest("header")).toBeVisible();
  expect(screen.getByLabelText("SPY return")).toHaveTextContent("+11.11%");
  expect(screen.getAllByText(/Month to date/)).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Final hour" }));
  expect(screen.getAllByText(/Window opens at/)).toHaveLength(2);
  expect(screen.queryByRole("table")).toBeNull();
});

it("loads longer ranges on demand and updates the SPY return in the title", async () => {
  const now = new Date("2026-12-18T15:36:00Z");
  const series = {
    SPY: [{ barStart: "2026-12-18T15:30:00Z", open: 100, close: 105 }],
    XLK: [{ barStart: "2026-12-18T15:30:00Z", open: 100, close: 110 }],
  };
  const normal = buildRotation(series, now);
  const long = buildRotation(series, now, [], {
    SPY: { "2026-09-18": 100, "2026-06-18": 100, "2026-01-02": 84 },
    XLK: { "2026-09-18": 100, "2026-06-18": 100, "2026-01-02": 80 },
  });
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) =>
      Response.json(String(input).includes("extended=1") ? long : normal),
    );
  render(
    <MarketRotation
      cells={[]}
      themes={[]}
      spyDay={null}
      asOf={normal.observedAt}
      live
      demo={false}
      onSelectSector={vi.fn()}
      onSelectSymbol={vi.fn()}
    />,
  );
  await screen.findByText("Awaiting matched sector prices");
  expect(
    fetch.mock.calls.every(([url]) => !String(url).includes("extended=1")),
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "3M" }));
  expect(await screen.findByText(/3 months · From/)).toBeVisible();
  expect(
    await screen.findByRole("button", { name: /Technology XLK/ }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "6M" }));
  expect(screen.getByText(/6 months · From/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "YTD" }));
  expect(screen.getByText(/Year to date · From/)).toBeVisible();
  expect(screen.getByLabelText("SPY return")).toHaveTextContent("+25.00%");
  expect(
    fetch.mock.calls.some(([url]) => String(url).includes("extended=1")),
  ).toBe(true);
});
