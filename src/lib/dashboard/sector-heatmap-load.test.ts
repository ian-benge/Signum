import { expect, it, vi } from "vitest";
import { fixtureQuotes } from "@/lib/fixtures/dashboard";
import { fixtureSectorRecords } from "@/lib/fixtures/watchlists";
import { loadDashboardSectorHeatmap } from "./sector-heatmap-load";

const { readHosted, fetchQuotes, listSectors } = vi.hoisted(() => ({
  readHosted: vi.fn(),
  fetchQuotes: vi.fn(),
  listSectors: vi.fn(),
}));

vi.mock("@/lib/dev/live-data", () => ({ localLiveEnabled: () => true }));
vi.mock("@/lib/dev/live-snapshot", () => ({ liveSnapshot: readHosted }));
vi.mock("@/lib/market-data/cache", () => ({
  getMarketDataCache: () => ({ getDashboardSnapshot: () => null }),
}));
vi.mock("@/lib/market-data/earnings/yahoo", () => ({ fetchYahooEquityQuotesDetailed: fetchQuotes }));
vi.mock("@/lib/watchlists/store", () => ({ listStoredSectors: listSectors }));

it("uses hosted tape first and requests supplemental quotes only for missing daily moves", async () => {
  const spy = fixtureQuotes.find(({ ticker }) => ticker === "SPY")!;
  readHosted.mockResolvedValue({ tape: [
    { ...spy, changePercent: 0.5 },
    { ...spy, ticker: "BRK-B", changePercent: null, last: 102, priorClose: 100 },
  ] });
  listSectors.mockResolvedValue({
    persistence: "supabase",
    sectors: [{
      ...fixtureSectorRecords()[0], id: "financials", kind: "sector", screenKey: null,
      symbols: ["BRK.B", "BLK", "UNPRICED"], benchmarkSymbol: "XLF",
    }],
  });
  fetchQuotes.mockResolvedValue({ quotes: new Map([
    ["BLK", { price: 101, previousClose: 100 }],
    ["XLF", { price: 105, previousClose: 100 }],
    ["UNPRICED", { price: null, previousClose: 100 }],
  ]) });

  const data = await loadDashboardSectorHeatmap({
    id: "user", firmId: "firm", role: "member", email: "member@example.com",
    displayName: null, isDemo: false,
  });

  expect(fetchQuotes).toHaveBeenCalledExactlyOnceWith(expect.arrayContaining(["BLK", "XLF"]));
  expect(fetchQuotes.mock.calls[0]?.[0]).not.toContain("SPY");
  expect(fetchQuotes.mock.calls[0]?.[0]).not.toContain("BRK.B");
  expect(data.cells).toEqual(expect.arrayContaining([
    expect.objectContaining({ key: "XLF", changePercent: 5 }),
  ]));
  expect(data.deskSectors[0]).toMatchObject({
    id: "financials", avg1dPercent: 1.5, vsSpy1dPercent: 1, returnCount: 2,
    symbolCount: 3, returnBasis: "members",
  });
  expect(data.supplemental).toBe(true);
  expect(data.movers.gainers.map(row => row.ticker)).toEqual(["XLF", "BRK.B", "BLK"]);
  expect(data.movers.priced).toBe(3);
});

it("includes a leader beyond the old supplemental quote cap", async () => {
  const symbols = Array.from({ length: 100 }, (_, index) => "S" + index);
  readHosted.mockResolvedValue({ tape: [] });
  listSectors.mockResolvedValue({
    persistence: "supabase",
    sectors: [{ ...fixtureSectorRecords()[0], symbols }],
  });
  fetchQuotes.mockResolvedValue({
    quotes: new Map([["S99", { price: 110, previousClose: 100 }]]),
  });
  const data = await loadDashboardSectorHeatmap({
    id: "user", firmId: "firm", role: "member", email: "member@example.com",
    displayName: null, isDemo: false,
  });
  expect(fetchQuotes).toHaveBeenLastCalledWith(expect.arrayContaining(["S99"]));
  expect(data.movers.gainers[0]).toMatchObject({ ticker: "S99", changePercent: 10 });
});
