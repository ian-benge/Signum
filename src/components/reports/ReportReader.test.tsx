/** @vitest-environment jsdom */

import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { ReportReader } from "@/components/reports/ReportReader";
import { getFixtureReport, listFixtureReports } from "@/lib/fixtures/reports";

describe("ReportReader", () => {
  afterEach(cleanup);

  it("does not invent fixture sibling links when none are supplied", () => {
    const report = getFixtureReport("rpt-demo-001");
    expect(report).not.toBeNull();

    render(<ReportReader report={report!} />);

    expect(
      screen.queryByRole("navigation", { name: "Same-day editions" }),
    ).not.toBeInTheDocument();
  });

  it("renders only the same-day editions supplied by the repository", () => {
    const report = getFixtureReport("rpt-demo-001");
    expect(report).not.toBeNull();
    const siblings = listFixtureReports().filter(
      (row) => row.tradingDate === report!.tradingDate && row.id !== report!.id,
    );

    render(<ReportReader report={report!} sameDayEditions={siblings} />);

    const navigation = screen.getByRole("navigation", {
      name: "Same-day editions",
    });
    expect(navigation).toHaveTextContent("Premarket");
    expect(navigation.querySelectorAll("a")).toHaveLength(siblings.length);
  });
});
