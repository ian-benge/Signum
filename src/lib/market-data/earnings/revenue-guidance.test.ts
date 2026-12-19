import { expect, it } from "vitest";
import { parseRevenueGuidance } from "./revenue-guidance";
import { quarterlyRevenue } from "./nasdaq";
import { guidanceFor } from "@/components/dashboard/EarningsResearch";

const source = "https://www.sec.gov/Archives/filing";
const parse = (text: string) =>
  parseRevenueGuidance(text, "2026-11-03", source);
it("recognizes percent and dollar tolerances, table outlooks and explicit ranges", () => {
  expect(
    parse(
      "For the fourth quarter of 2026, AMD expects revenue to be approximately $17 billion, plus or minus 3%.",
    ),
  ).toMatchObject({ low: 16490000000, high: 17510000000, source });
  expect(
    parse(
      "For the third quarter of 2026, AMD expects revenue to be approximately $13 billion, plus or minus $300 million.",
    ),
  ).toMatchObject({ low: 12700000000, high: 13300000000 });
  expect(
    parse(
      "Guidance for the second quarter of 2027: GAAP Outlook Non-GAAP Outlook Revenue $68.0 billion &plusmn; $1.5 billion",
    ),
  ).toMatchObject({ low: 66500000000, high: 69500000000 });
  expect(
    parse(
      "Outlook for the fourth quarter of fiscal 2027 is as follows: Revenue is expected to be $12 billion to $14 billion.",
    ),
  ).toMatchObject({ low: 12e9, high: 14e9 });
});
it("never substitutes an annual, reported, or segment number for a quarter's guidance", () => {
  expect(
    parse("For fiscal year 2026, AMD expects revenue of $20 billion."),
  ).toBeNull();
  expect(
    parse("For the third quarter of 2026, AMD revenue was $15 billion."),
  ).toBeNull();
  expect(
    parse(
      "For the fourth quarter of 2026, gaming revenue is expected to be $15 billion.",
    ),
  ).toBeNull();
});
it("matches guidance to the following quarter only", () => {
  const g = {
    issued: "2026-11-03",
    period: "fourth quarter of 2026",
    low: 16e9,
    high: 17e9,
    source,
  };
  expect(guidanceFor([g], "2027-02-02", "2026-11-03", "2026-12-18")).toEqual(g);
  expect(
    guidanceFor([g], "2026-11-03", "2026-08-04", "2026-12-18"),
  ).toBeUndefined();
  expect(
    guidanceFor([g], "2027-05-04", undefined, "2026-12-18"),
  ).toBeUndefined();
});
it("uses the fiscal month and statement units to match actual revenue", () => {
  const rows = [
    {
      value1: "Total Revenue",
      value2: "$13,377,000",
      value3: "$11,536,000",
      value4: "--",
    },
  ];
  const headers = {
    value1: "Quarterly Ending:",
    value2: "9/26/2026",
    value3: "6/27/2026",
    value4: "3/28/2026",
  };
  expect([...quarterlyRevenue({ headers, rows })]).toEqual([
    ["Sep 2026", 13377000000],
    ["Jun 2026", 11536000000],
  ]);
  expect(
    quarterlyRevenue({
      headers: { ...headers, value1: "Annual Ending:" },
      rows,
    }).size,
  ).toBe(0);
});
