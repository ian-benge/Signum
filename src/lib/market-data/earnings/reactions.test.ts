import { afterEach, expect, it, vi } from "vitest";
import { announcementTimes, earningsReactions, liveReturn } from "./reactions";
import { reactionWindow, priceReturn } from "./reaction-window";
import { combineReports, type Report } from "./reports";
import { archiveReports } from "./archive";
import { nasdaq } from "./nasdaq";

vi.mock("./archive", () => ({ archiveReports: vi.fn() }));
vi.mock("./nasdaq", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./nasdaq")>()),
  nasdaq: vi.fn(),
}));
afterEach(() => {
  vi.resetAllMocks();
});

const mu: Report = {
  ticker: "MU",
  companyName: "Micron",
  reportDate: "2026-12-17",
  session: "amc",
  epsEstimate: 38.23,
  epsActual: 39.65,
  marketCap: 1e11,
  fiscalPeriod: "Nov 2026",
};
const quote = {
  isRealTime: true,
  lastTradeTimestamp: "Dec 18, 2026 1:26 PM ET",
  lastSalePrice: "$808.68",
  netChange: "-51.13",
};
const window = reactionWindow(mu.reportDate, mu.session)!;
const now = Date.parse("2026-12-18T18:26:25Z");

it("maps Thursday after close and Friday before open to the same session", () => {
  expect(window).toEqual(reactionWindow("2026-12-18", "bmo"));
  expect(window).toMatchObject({ baseline: "2026-12-17", date: "2026-12-18" });
  expect(reactionWindow("2026-12-18", "unknown")).toBeNull();
  expect(priceReturn(100, 100)).toBe(0);
  expect(priceReturn(0, 101)).toBeNull();
});

it("skips holidays and weekends, respects daylight saving and early closes", () => {
  expect(reactionWindow("2026-07-02", "amc")).toMatchObject({
    date: "2026-07-06",
    close: Date.parse("2026-07-06T20:00:00Z"),
  });
  expect(reactionWindow("2026-11-27", "bmo")).toMatchObject({
    baseline: "2026-11-25",
    close: Date.parse("2026-11-27T18:00:00Z"),
  });
  expect(reactionWindow("2026-12-24", "amc")?.date).toBe("2026-12-28");
});

it("matches a specific issuer and date, including before-open and after-close reports", () => {
  const html =
    "<title> MU Micron </title><td>Dec. 17, 2026</td><td>AC</td> Sept. 30, 2026 BO";
  expect([...announcementTimes(html, "MU")]).toEqual([
    ["2026-12-17", "amc"],
    ["2026-09-30", "bmo"],
  ]);
  expect(announcementTimes(html, "AMD").size).toBe(0);
});

it("checks quote timestamps, flags delayed prices and refuses after-hours ticks", () => {
  expect(liveReturn(quote, window, now)).toMatchObject({
    percent: -5.95,
    state: "live",
  });
  expect(liveReturn(quote, window, now + 180000)?.state).toBe("delayed");
  expect(
    liveReturn(
      { ...quote, lastTradeTimestamp: "Dec 17, 2026 3:59 PM ET" },
      window,
      now,
    ),
  ).toBeNull();
  expect(liveReturn(quote, window, window.close)).toBeNull();
  expect(liveReturn(quote, window, window.open - 1)).toBeNull();
});

it("polls an active report, waits for both exact closes and saves only the final result", async () => {
  const archive = vi.mocked(archiveReports).mockResolvedValue([mu]);
  const provider = vi.mocked(nasdaq);
  const request = () => earningsReactions("MU", [mu], window.close + 60000);
  provider.mockResolvedValueOnce({
    marketStatus: "U.S. Trading Session",
    primaryData: quote,
  });
  expect((await earningsReactions("MU", [mu], now))[mu.reportDate]?.state).toBe(
    "live",
  );
  expect(archive).toHaveBeenCalledTimes(1);
  const baseline = { date: "12/17/2026", close: "$100" };
  provider.mockResolvedValueOnce({
    tradesTable: { rows: [baseline, { date: "12/21/2026", close: "$215" }] },
  });
  expect(await request()).toEqual({});
  expect(archive).toHaveBeenCalledTimes(2);
  provider.mockResolvedValueOnce({
    tradesTable: { rows: [baseline, { date: "12/18/2026", close: "$105.23" }] },
  });
  const reaction = (await request())[mu.reportDate];
  expect(reaction).toEqual({
    date: "2026-12-18",
    percent: 5.23,
    session: "amc",
    state: "closed",
  });
  expect(archive).toHaveBeenLastCalledWith({ ticker: "MU" }, [
    { ...mu, reaction },
  ]);
  archive.mockResolvedValue(
    combineReports([
      { ...mu, reaction },
      { ...mu, session: "unknown" },
    ]),
  );
  expect((await request())[mu.reportDate]).toEqual(reaction);
  expect(provider).toHaveBeenCalledTimes(3);
});
