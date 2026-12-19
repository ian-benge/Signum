import { expect, it } from "vitest";
import { leadingActuals, michiganActuals } from "./current-release-actuals";

it("rejects stale surveys and uses current values instead of previous readings", () => {
  const page = `Final Results for December 2026
    Index of Consumer Sentiment 56.4 51.5
    Next data release: Friday, January 08, 2027
    Year-ahead inflation expectations ticked down from 3.7% last month to 3.5% this month.
    Long-run inflation expectations ticked down from 3.3% to 3.2%.`;
  expect(michiganActuals(page, "2026-12-18")).toMatchObject({
    "Michigan Consumer Sentiment": "56.4",
    "Michigan 1-Year Inflation Expectations": "3.5%",
    "Michigan 5-Year Inflation Expectations": "3.2%",
  });
  expect(
    michiganActuals(
      page.replace("January 08, 2027", "December 18, 2026"),
      "2026-12-18",
    ),
  ).toEqual({});
  expect(michiganActuals(page, "2027-01-08")).toEqual({});
});

it("reads the signed monthly LEI change only on the publication date", () => {
  const page =
    "Latest Press Release Updated: Friday, December 18, 2026 The Conference Board Leading Economic Index&reg; (LEI) for the US declined by 0.5% in November";
  expect(leadingActuals(page, "2026-12-18")).toEqual({
    "US Leading Index": "-0.5%",
  });
  expect(leadingActuals(page, "2026-12-19")).toEqual({});
});
