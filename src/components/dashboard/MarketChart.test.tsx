/** @vitest-environment jsdom */

import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarketChart } from "@/components/dashboard/MarketChart";

afterEach(() => {
  cleanup();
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
