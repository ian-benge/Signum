/** @vitest-environment jsdom */

import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarketChart } from "@/components/dashboard/MarketChart";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const baseProps = {
  initialSeries: {},
  initialSymbol: "TSLA",
  symbol: "TSLA",
  coverageLabel: "Mock data",
  asOf: "2026-08-21T14:30:00.000Z",
  marketSession: "regular",
} as const;

describe("MarketChart", () => {
  it("serializes slow history reads and cancels the active one on collapse", async () => {
    vi.useFakeTimers();
    const pending = Promise.withResolvers<Response>();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockReturnValue(pending.promise);
    render(<MarketChart {...baseProps} mode="provider" />);
    await act(() => vi.advanceTimersByTimeAsync(16_000));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const signal = fetchSpy.mock.calls[0][1]?.signal;
    fireEvent.click(screen.getByRole("button", { name: "Collapse chart" }));
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      pending.resolve(Response.json({ bars: [], feedCoverage: "obsolete" }));
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("OBSOLETE")).toBeNull();
  });

  it("reflects a failed poll and clears its warning when history recovers", async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ error: "Feed limited" }, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ bars: [], feedCoverage: "iex" }));
    render(<MarketChart {...baseProps} mode="provider" />);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByText("Feed limited")).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(screen.queryByText("Feed limited")).toBeNull();
    expect(screen.getByText("IEX")).toBeVisible();
  });

  it("keeps the dashboard workstation compact until it is opened", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    render(<MarketChart {...baseProps} mode="mock" defaultOpen={false} />);

    expect(screen.getAllByText("TSLA", { exact: true })).not.toHaveLength(0);
    expect(screen.getByRole("button", { name: "Open chart" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByRole("img")).toBeNull();
    await waitFor(() => expect(fetchSpy).not.toHaveBeenCalled());
  });

  it("does not request or invent history when chart data is unavailable", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    render(<MarketChart {...baseProps} mode="unavailable" />);

    expect(screen.getAllByText("Unavailable").length).toBeGreaterThan(0);
    expect(screen.getByText(/No fallback values are plotted/)).toBeTruthy();
    await waitFor(() => expect(fetchSpy).not.toHaveBeenCalled());
  });
});
