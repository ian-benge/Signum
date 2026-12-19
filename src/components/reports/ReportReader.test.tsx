/** @vitest-environment jsdom */

import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { ReportReader } from "@/components/reports/ReportReader";
import { getFixtureReport, listFixtureReports } from "@/lib/fixtures/reports";

describe("ReportReader", () => {
  afterEach(cleanup);

  it("shows the method on the archived snapshot independently of job completion", () => {
    const report = getFixtureReport("rpt-demo-001")!;
    const { rerender } = render(
      <ReportReader
        report={{
          ...report,
          document: {
            ...report.document!,
            generation: {
              method: "deterministic",
              reason: "processing_restriction",
              completed: [],
            },
          },
        }}
      />,
    );
    expect(
      screen.getByText(
        /Deterministic analysis · external processing restricted/,
      ),
    ).toBeVisible();
    rerender(
      <ReportReader
        report={{
          ...report,
          document: {
            ...report.document!,
            generation: {
              method: "ai_assisted",
              completed: [
                "causal_synthesis",
                "section_drafting",
                "editorial_pass",
              ],
            },
          },
        }}
      />,
    );
    expect(screen.getByText(/AI-assisted editing/)).toBeVisible();
    expect(
      screen.getByText(/causal synthesis, section drafting, editorial pass/),
    ).toBeInTheDocument();
    rerender(<ReportReader report={report} />);
    expect(screen.getByText(/Generation method not recorded/)).toBeVisible();
  });

  it.each(["rpt-demo-001", "rpt-demo-002", "rpt-demo-003"])(
    "matches both outlines to rendered sections for %s in reading order",
    (id) => {
      const report = getFixtureReport(id)!;
      const { container } = render(<ReportReader report={report} />);
      const targets = Array.from(
        container.querySelectorAll("article > [id]"),
        (node) => `#${node.id}`,
      );
      expect(targets[0]).toBe("#section-1-executive-summary");
      expect(new Set(targets).size).toBe(targets.length);
      expect(targets.slice(-2)).toEqual(["#citations", "#run-metadata"]);
      const outlines = container.querySelectorAll(
        'nav[aria-label="Report section outline"]',
      );
      expect(outlines).toHaveLength(2);
      for (const outline of outlines) {
        const links = Array.from(
          outline.querySelectorAll("a"),
          (link) => link.hash,
        );
        expect(links).toEqual(targets);
      }
      expect(screen.getByText(report.job!.id)).not.toBeVisible();
      expect(screen.getByText(/DEMO fixtures — not for trading/)).toBeVisible();
    },
  );

  it("uses plain archive section IDs when no structured document is attached", () => {
    const report = getFixtureReport("rpt-demo-001")!;
    const { container } = render(
      <ReportReader
        report={{
          ...report,
          document: undefined,
          sections: [{ title: "Original", body: "Original text" }],
        }}
      />,
    );
    expect(container.querySelector("#section-1-original")).toHaveTextContent(
      "Original text",
    );
    expect(
      container.querySelectorAll('a[href="#section-1-original"]'),
    ).toHaveLength(2);
  });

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
