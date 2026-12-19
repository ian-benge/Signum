import { expect, it } from "vitest";
import { parseNasdaqListings } from "./listings";

it("reads Nasdaq-listed companies and skips ETFs, test symbols and the footer", () => {
  const rows = [
    "Symbol|Security Name|Market Category|Test Issue|Financial Status|Round Lot Size|ETF|NextShares",
    "AMD|Advanced Micro Devices|Q|N|N|40|N|N",
    "MU|Micron Technology|Q|N|N|10|N|N",
    "QSIX|Example ETF|G|N|N|100|Y|N",
    "ZVZZT|Test issue|Q|Y|N|100|N|N",
    "File Creation Time: 1218202612:11|||||||",
  ];
  expect([...parseNasdaqListings(rows.join("\r\n"))]).toEqual(["AMD", "MU"]);
  expect(() => parseNasdaqListings("<html>Error</html>")).toThrow();
});
