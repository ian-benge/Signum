/** @vitest-environment jsdom */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { emptyCalendarMeta } from "@/lib/market-data/earnings/types";
import { calendarWithReports } from "@/lib/market-data/earnings/reports";
import { EarningsCalendar } from "./EarningsCalendar";
import { DashboardEarningsProvider } from "./DashboardEarningsProvider";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("defaults to the full $10B calendar, switches weeks, and looks up a company with no next date even if the legacy API fails", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T17:00:00Z"));
  const mu = {
    ticker: "MU",
    companyName: "Micron Technology",
    reportDate: "2026-12-17",
    fiscalPeriod: "Nov 2026",
    epsEstimate: 38.23,
    epsActual: 39.65,
    session: "unknown",
    marketCap: 973948910000,
  };
  const other = {
    ...mu,
    ticker: "ABC",
    companyName: "Smaller Company",
    reportDate: "2026-12-18",
    marketCap: 1000,
  };
  const upcoming = {
    ...mu,
    ticker: "NEW",
    companyName: "Future Company",
    reportDate: "2026-12-21",
    session: "amc",
    epsActual: null,
    epsEstimate: 2.31,
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (path) => {
    const url = new URL(String(path), "http://localhost");
    if (url.pathname === "/api/dashboard/earnings/reactions") {
      expect(url.searchParams.get("ticker")).toBe("MU");
      return Response.json({
        "2026-12-17": {
          date: "2026-12-18",
          session: "amc",
          state: "live",
          percent: -5.91,
          asOf: "2026-12-18T16:59:00Z",
        },
        "2026-09-30": {
          date: "2026-10-01",
          session: "amc",
          state: "closed",
          percent: 3.03,
        },
      });
    }
    if (url.pathname !== "/api/dashboard/earnings")
      return new Response(null, { status: 503 });
    if (url.searchParams.has("listings"))
      return Response.json(["MU", "ABC", "NEW"]);
    if (url.searchParams.has("q"))
      return Response.json({
        ticker: "MU",
        name: "Micron Technology",
        reports: [
          mu,
          {
            ...mu,
            reportDate: "2026-09-30",
            fiscalPeriod: "Aug 2026",
            epsActual: 33.19,
            epsEstimate: 31.41,
          },
        ],
        forecast: { date: null, period: "Feb 2027", estimate: 41.69 },
      });
    return Response.json({
      reports:
        url.searchParams.get("week") === "2026-12-14"
          ? [mu, other]
          : [upcoming],
      partial: false,
    });
  });
  render(<DashboardEarningsProvider><EarningsCalendar /></DashboardEarningsProvider>);
  expect(screen.getByLabelText("Market cap filter")).toHaveValue("10b");
  expect(screen.queryByText(/Today \/ tomorrow/)).toBeNull();
  expect(await screen.findByText(/No companies on the calendar/)).toBeVisible();
  expect(screen.queryByText("ABC")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Next week" }));
  expect(await screen.findByText("NEW")).toBeVisible();
  expect(screen.getByText("EPS est. $2.31")).toBeVisible();
  expect(screen.queryByText(/EPS actual/)).toBeNull();
  fireEvent.change(
    screen.getAllByPlaceholderText("Search ticker or company")[0],
    { target: { value: "Micron" } },
  );
  expect(
    await screen.findByText("$41.69", {}, { timeout: 3000 }),
  ).toBeVisible();
  expect(screen.getByText(/Date pending/)).toBeVisible();
  expect(screen.getByText("MU earnings history")).toBeVisible();
  expect(screen.getByText("$33.19 / $31.41")).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "Previous earnings report" }),
  );
  expect(screen.getByRole("heading", { name: "Dec 17, 2026" })).toBeVisible();
  expect(screen.getAllByText("$39.65 / $38.23")).toHaveLength(2);
  expect(await screen.findByText("+3.03%")).toBeVisible();
  expect(screen.getAllByText("\u22125.91%").length).toBeGreaterThanOrEqual(2);
  expect(
    screen.getByRole("columnheader", { name: "Stock move" }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Collapse" }));
  expect(screen.getByRole("button", { name: "Full calendar" })).toBeVisible();
  expect(screen.queryByLabelText("Market cap filter")).toBeNull();
});

it("opens AMD on its next date and moves across reports, guidance and historical metrics without clearing search", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T17:00:00Z"));
  const report = {
    ticker: "AMD",
    companyName: "Advanced Micro Devices",
    session: "amc",
    marketCap: 100e9,
    reportDate: "2026-11-03",
    fiscalPeriod: "Sep 2026",
    epsActual: 1.84,
    epsEstimate: 1.68,
    revenueActual: 13377000000,
    reaction: {
      date: "2026-11-04",
      session: "amc",
      state: "closed",
      percent: 4.32,
    },
  };
  const history = [
    report,
    {
      ...report,
      reportDate: "2026-08-04",
      fiscalPeriod: "Jun 2026",
      epsActual: 1.44,
      epsEstimate: 1.35,
      revenueActual: 11536000000,
      reaction: { ...report.reaction, date: "2026-08-05", percent: -2 },
    },
  ];
  const forecast = { period: "Dec 2026", estimate: 2.59, date: "2027-02-02" };
  const guide = {
    issued: "2026-11-03",
    period: "fourth quarter of 2026",
    low: 16490000000,
    high: 17510000000,
    source: "https://www.sec.gov/Archives/example",
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname.endsWith("/guidance"))
      return Response.json([
        guide,
        {
          ...guide,
          issued: "2026-08-04",
          period: "third quarter of 2026",
          low: 12700000000,
          high: 13300000000,
        },
      ]);
    if (url.pathname !== "/api/dashboard/earnings")
      return new Response(null, { status: 503 });
    if (url.searchParams.has("listings")) return Response.json(["AMD"]);
    if (url.searchParams.has("q"))
      return Response.json({
        ticker: "AMD",
        name: report.companyName,
        reports: history,
        forecast,
      });
    return Response.json({ reports: [], partial: false });
  });
  render(<DashboardEarningsProvider><EarningsCalendar /></DashboardEarningsProvider>);
  const input = screen.getAllByPlaceholderText("Search ticker or company")[0];
  fireEvent.change(input, { target: { value: "AMD" } });
  expect(
    await screen.findByRole(
      "heading",
      { name: "Feb 2, 2027" },
      { timeout: 3000 },
    ),
  ).toBeVisible();
  expect(await screen.findByText("$16.49B \u2013 $17.51B")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Next earnings report" }),
  ).toBeDisabled();
  const previous = screen.getByRole("button", {
    name: "Previous earnings report",
  });
  fireEvent.click(previous);
  expect(screen.getByRole("heading", { name: "Nov 3, 2026" })).toBeVisible();
  expect(screen.getByText("$12.70B \u2013 $13.30B")).toBeVisible();
  expect(screen.getAllByText("+4.32%").length).toBeGreaterThan(1);
  expect(screen.getAllByText("$13.38B").length).toBeGreaterThan(1);
  expect(input).toHaveValue("AMD");
  fireEvent.click(screen.getByRole("button", { name: "Revenue" }));
  expect(screen.getByRole("group", { name: "Revenue history" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Stock move" }));
  fireEvent.click(
    screen.getByRole("button", { name: /Aug 4, 2026 .*Stock move/ }),
  );
  expect(screen.getByRole("heading", { name: "Aug 4, 2026" })).toBeVisible();
  expect(previous).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Next earnings report" }));
  expect(screen.getByRole("heading", { name: "Nov 3, 2026" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Upcoming report" }));
  expect(screen.getByRole("heading", { name: "Feb 2, 2027" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Full calendar" }));
  expect(input).toHaveValue("");
  expect(screen.getByRole("button", { name: "Previous week" })).toBeVisible();
});

it("shows only Nasdaq listings from both feeds in the calendar and collapsed view", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-16T17:00:00Z"));
  const report = {
    ticker: "AMD",
    companyName: null,
    reportDate: "2026-12-16",
    fiscalPeriod: null,
    epsEstimate: 1.68,
    epsActual: null,
    marketCap: 100e9,
    session: "unknown" as const,
  };
  const len = { ...report, ticker: "LEN.B" };
  const kep = { ...report, ticker: "KEP" };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/api/market/earnings") {
      return Response.json({
        events: calendarWithReports([], [len], report.reportDate),
        meta: emptyCalendarMeta({ from: "2026-12-14", to: "2026-12-18" }),
      });
    }
    if (url.searchParams.has("listings")) return Response.json(["AMD"]);
    return Response.json({ reports: [report, kep], partial: false });
  });
  render(<DashboardEarningsProvider><EarningsCalendar /></DashboardEarningsProvider>);
  expect(await screen.findByText("AMD")).toBeVisible();
  expect(screen.queryByText("LEN.B")).toBeNull();
  expect(screen.queryByText("KEP")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Collapse" }));
  expect(screen.getByRole("button", { name: "AMD" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "LEN.B" })).toBeNull();
  expect(screen.queryByRole("button", { name: "KEP" })).toBeNull();
});
