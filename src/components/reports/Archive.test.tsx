/** @vitest-environment jsdom */

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ArchiveFilters } from "./ArchiveFilters";
import { ArchiveResults } from "./ArchiveResults";

describe("Research archive", () => {
  afterEach(cleanup);

  it("restores filter controls when the URL changes without a full reload", () => {
    const { rerender } = render(
      <ArchiveFilters values={{ q: "AMD", edition: "midday" }} hasFilters />,
    );
    const search = screen.getByRole("searchbox", { name: "Search research" });
    fireEvent.change(search, { target: { value: "VRT" } });
    expect(screen.getByRole("link", { name: "Reset" })).toHaveAttribute(
      "href",
      "/archive",
    );
    rerender(<ArchiveFilters values={{}} hasFilters={false} />);
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.getByRole("combobox")).toHaveValue("");
  });

  it("has one link per report with metadata and full coverage available on expansion", () => {
    render(
      <ArchiveResults
        hasFilters={false}
        reports={[
          {
            id: "brief-1",
            tradingDate: "2026-08-10",
            edition: "midday",
            status: "partial",
            headlineSummary: "Semiconductors lead the market",
            tickers: ["VRT", "NVDA", "AMD", "TLT", "SPY", "AVGO"],
            completedAt: "2026-08-10T16:35:00Z",
          },
        ]}
      />,
    );
    expect(screen.getByRole("link")).toHaveAccessibleName(
      "Open Midday report for Aug 10, 2026",
    );
    expect(screen.getByText("Partial")).toBeVisible();
    const id = screen.getByText(/Report ID: brief-1/);
    expect(id).not.toBeVisible();
    fireEvent.click(screen.getByText("Semiconductors lead the market"));
    expect(id).toBeVisible();
    expect(screen.getByText(/AVGO/)).toBeVisible();
    expect(screen.getByText(/11:35 AM CT/)).toBeVisible();
  });
});
