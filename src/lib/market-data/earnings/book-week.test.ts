import { expect, it } from "vitest";
import { remainingBookEarnings } from "./book-week";
import type { EarningsSession } from "./types";

function report(
  ticker: string,
  reportDate: string,
  session: EarningsSession = "unknown",
) {
  return { ticker, reportDate, session, epsActual: null };
}
const noon = new Date("2026-12-16T18:00:00Z");
it("uses all open underlyings and one report per issuer, ordered in Chicago time", () => {
  const rows = [
    report("NVDA", "2026-12-18"),
    report("BRK.B", "2026-12-17", "bmo"),
    report("AMD", "2026-12-16", "amc"),
    report("NVDA", "2026-12-18", "during"),
    report("MSFT", "2026-12-16", "amc"),
    report("META", "2026-12-21"),
  ];
  expect(
    remainingBookEarnings(
      ["NVDA270115C00100000", "AMD", "AMD", "BRK-B", "META"],
      rows,
      noon,
    ),
  ).toEqual([rows[2], rows[1], rows[3]]);
});
it("removes reported earnings including zero EPS, past days and elapsed sessions", () => {
  expect(
    remainingBookEarnings(
      ["A", "B", "C", "D", "E"],
      [
        report("A", "2026-12-15", "amc"),
        report("B", "2026-12-16", "bmo"),
        report("C", "2026-12-16", "amc"),
        { ...report("C", "2026-12-16"), epsActual: 0 },
        { ...report("D", "2026-12-16"), revenueActual: 100 },
        report("E", "2026-12-16"),
      ],
      noon,
    ).map((r) => r.ticker),
  ).toEqual(["E"]);
});
it("retains an after-close risk until results arrive even after UTC midnight", () => {
  const late = new Date("2026-12-19T00:30:00Z");
  const rows = [
    report("AMD", "2026-12-18", "amc"),
    report("NVDA", "2026-12-18", "during"),
  ];
  expect(remainingBookEarnings(["AMD", "NVDA"], rows, late)).toEqual([rows[0]]);
  expect(remainingBookEarnings([], rows, late)).toEqual([]);
});
