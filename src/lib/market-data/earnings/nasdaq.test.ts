import { describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localArchive } from "./archive";
import { calendarWithReports, historyWithReports } from "./reports";
import { readNasdaqDay, readNasdaqHistory, parseOptionMove } from "./nasdaq";
import { impliedForEvent } from "./service";
import type { YahooOptionChain } from "./types";

const today = "2026-12-18";
const [mu] = readNasdaqDay(
  "2026-12-17",
  {
    asOf: "Thu, Dec 17, 2026",
    rows: [
      {
        symbol: "MU",
        name: "Micron Technology",
        marketCap: "$973,948,910,000",
        time: "time-not-supplied",
        eps: "$39.65",
        epsForecast: "$38.23",
        fiscalQuarterEnding: "Nov/2026",
      },
    ],
  },
  today,
);

describe("public earnings data", () => {
  it("keeps actuals, estimates and market cap together on the correct date", () => {
    expect(mu).toMatchObject({
      reportDate: "2026-12-17",
      epsActual: 39.65,
      epsEstimate: 38.23,
      marketCap: 973948910000,
    });
    const [event] = calendarWithReports([], [mu], today);
    const [merged] = calendarWithReports(
      [{ ...event, marketCap: null, epsActual: null, session: "amc" }],
      [mu],
      today,
    );
    expect(merged).toMatchObject({
      epsActual: 39.65,
      epsEstimate: 38.23,
      session: "amc",
      marketCap: 973948910000,
    });
    expect(() =>
      readNasdaqDay(
        "2026-12-16",
        { asOf: "Thu, Dec 17, 2026", rows: [] },
        today,
      ),
    ).toThrow();
  });
  it("preserves a loss estimate without using last year's EPS or future results", () => {
    const [upcoming] = readNasdaqDay(
      "2027-01-15",
      {
        asOf: "Fri, Jan 15, 2027",
        rows: [
          {
            symbol: "ABC",
            time: "time-pre-market",
            eps: "$5",
            lastYearEPS: "$3",
            epsForecast: "($0.34)",
          },
        ],
      },
      today,
    );
    expect(upcoming).toMatchObject({
      epsActual: null,
      epsEstimate: -0.34,
      session: "bmo",
    });
  });
  it("stores quarterly results, reads them by ticker across restarts and preserves cap on subsequent updates", async () => {
    const dir = await mkdtemp(join(tmpdir(), "signum-earnings-"));
    try {
      await localArchive(dir, { from: "2026-12-14", to: "2026-12-18" }, [mu]);
      const reports = readNasdaqHistory(
        "MU",
        null,
        [
          {
            dateReported: "12/17/2026",
            fiscalQtrEnd: "Nov 2026",
            eps: 39.65,
            consensusForecast: "38.23",
          },
          {
            dateReported: "9/30/2026",
            fiscalQtrEnd: "Aug 2026",
            eps: 33.19,
            consensusForecast: "31.41",
          },
        ],
        today,
      );
      await localArchive(dir, { ticker: "MU" }, reports);
      const saved = await localArchive(dir, { ticker: "MU" }, []);
      expect(saved).toHaveLength(2);
      expect(saved.find((r) => r.reportDate === mu.reportDate)?.marketCap).toBe(
        mu.marketCap,
      );
      const history = historyWithReports(null, {
        ticker: "MU",
        name: null,
        reports: saved,
        forecast: null,
      });
      expect(history?.quarters.map((q) => q.epsActual)).toEqual([39.65, 33.19]);
      expect(history?.quarters[0].epsEstimate).toBe(38.23);
      expect(await localArchive(dir, { ticker: "MSFT" }, [])).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
describe("event-specific option prices", () => {
  it("selects the nearest strike of the first eligible expiry using both mids", () => {
    const move = parseOptionMove(
      {
        lastTrade: "LAST TRADE: $100.00",
        table: {
          rows: [
            { expirygroup: "January 15, 2027" },
            { strike: "100", c_Bid: 1, c_Ask: 2, p_Bid: 1, p_Ask: 2 },
            { expirygroup: "January 22, 2027" },
            { strike: "105", c_Bid: 2, c_Ask: 3, p_Bid: 7, p_Ask: 8 },
            { strike: "100", c_Bid: 4, c_Ask: 5, p_Bid: 3, p_Ask: 4 },
          ],
        },
      },
      "2027-01-16",
    );
    expect(move).toMatchObject({
      spot: 100,
      expiry: "2027-01-22",
      strike: 100,
      percent: 8,
      dollars: 8,
    });
  });
  it("does not revert to the front expiry if the post-announcement chain fails", async () => {
    const front = Date.parse("2027-01-15") / 1000;
    const fetchChain = vi
      .fn()
      .mockResolvedValueOnce({
        expiration: front,
        expirationDates: [front, front + 604800],
      } as YahooOptionChain)
      .mockResolvedValueOnce(null);
    expect(
      await impliedForEvent("MU", "2027-01-15", "amc", fetchChain),
    ).toBeNull();
    expect(fetchChain).toHaveBeenLastCalledWith("MU", front + 604800);
  });
});
