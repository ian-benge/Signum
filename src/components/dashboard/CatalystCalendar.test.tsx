/** @vitest-environment jsdom */

import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CatalystCalendar } from "@/components/dashboard/CatalystCalendar";

it("checks again after one minute and displays the new actual without reloading", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-18T15:00:00Z"));
  const event = {
    id: "sentiment",
    title: "Michigan Consumer Sentiment",
    country: "USD",
    scheduledAt: "2026-12-18T15:00:00Z",
    consensus: 55.7,
  };
  const get = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      Response.json({ week: "2026-12-13", events: [event] }),
    )
    .mockResolvedValueOnce(
      Response.json({
        week: "2026-12-13",
        events: [{ ...event, actual: 56.4 }],
      }),
    );
  await act(async () => {
    render(<CatalystCalendar events={[]} />);
  });
  expect(screen.queryByText("56.4")).toBeNull();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(get).toHaveBeenCalledTimes(2);
  expect(get.mock.calls[1][1]?.cache).toBe("no-store");
  expect(screen.getByText("56.4")).toBeVisible();
  expect(screen.getByText("Est. 55.7")).toBeVisible();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("browses beyond the snapshot in either direction and keeps the week when filtering", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T18:00:00Z"));
  const release = {
    id: "bea-pce",
    title: "Personal Income and Outlays",
    country: "USD",
    scheduledAt: "2026-12-23T13:30:00Z",
    providerName: "BEA",
    category: "economic",
    sourceQuality: "primary",
  };
  const fetchWeek = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const week = new URL(String(input), "http://localhost").searchParams.get(
        "week",
      );
      return Response.json({
        week,
        events: week === "2026-12-20" ? [release] : [],
      });
    });

  render(<CatalystCalendar events={[]} />);
  expect(screen.getByLabelText("Catalyst market")).toHaveTextContent("USD");
  const jump = screen.getByLabelText("Jump to date");
  expect(jump).toHaveValue("2026-12-18");
  fireEvent.click(screen.getByRole("button", { name: "Next week" }));
  expect(await screen.findByText(release.title)).toBeVisible();
  expect(jump).toHaveValue("2026-12-23");
  fireEvent.click(screen.getByRole("button", { name: "Catalyst market" }));
  fireEvent.click(screen.getByRole("option", { name: "EUR" }));
  expect(jump).toHaveValue("2026-12-20");
  expect(screen.queryByText(release.title)).toBeNull();

  fireEvent.change(jump, { target: { value: "2027-04-12" } });
  expect(jump).toHaveValue("2027-04-12");
  expect(screen.getByRole("button", { name: "2027-04-12, 0 releases" })).toHaveAttribute("aria-pressed", "true");
  expect(
    await screen.findByText("No published events for this week and market."),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "This week" }));
  fireEvent.click(screen.getByRole("button", { name: "Previous week" }));
  expect(jump).toHaveValue("2026-12-06");
  expect(fetchWeek.mock.calls.map(([url]) => url)).toContain(
    "/api/dashboard/catalysts?week=2026-12-06",
  );
});

it("shows the comparison inline only after release and keeps other markets selectable", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T14:00:00Z"));
  const release = {
    id: "claims",
    title: "Unemployment Claims",
    country: "US",
    scheduledAt: "2026-12-18T13:30:00Z",
    consensus: "195K",
    providerName: "forex-factory",
    category: "economic",
    sourceQuality: "secondary",
  };
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({
      week: "2026-12-13",
      events: [
        release,
        {
          ...release,
          id: "sentiment",
          title: "Consumer Sentiment",
          scheduledAt: "2026-12-18T15:00:00Z",
          actual: 99,
          consensus: 55.8,
        },
        { ...release, id: "eur", country: "EUR", title: "Eurozone CPI" },
      ],
      prints: [
        {
          ...release,
          id: "nasdaq",
          title: "Initial Jobless Claims",
          actual: "181K",
          providerName: "Nasdaq",
        },
      ],
    }),
  );
  render(<CatalystCalendar events={[]} />);
  const past = await screen.findByRole("button", {
    name: /Unemployment Claims/,
  });
  expect(past).toHaveTextContent("Actual 181K");
  expect(past).toHaveTextContent("Est. 195K");
  expect(past).not.toHaveTextContent("Surprise");
  const future = screen.getByRole("button", { name: /Consumer Sentiment/ });
  expect(future).toHaveTextContent("Est. 55.8");
  expect(future).not.toHaveTextContent(/Actual|Surprise|99/);
  fireEvent.click(future);
  expect(screen.queryByText("99")).toBeNull();
  expect(screen.queryByText("Eurozone CPI")).toBeNull();
  fireEvent.click(screen.getByLabelText("Catalyst market"));
  fireEvent.click(screen.getByRole("option", { name: "ALL" }));
  expect(screen.getByText("Eurozone CPI")).toBeVisible();
});
