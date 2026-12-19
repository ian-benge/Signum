import { describe, expect, it } from "vitest";
import { buildRotation, rotationBaskets } from "./rotation";
import type { CoverageSector } from "@/lib/watchlists/types";

const bar = (time: string, open: number, close = open) => ({
  barStart: "2026-12-" + time + ":00Z",
  open,
  close,
});
const spy = [
  bar("14T14:30", 90),
  bar("18T14:30", 100),
  bar("18T15:25", 102),
  bar("18T15:30", 102, 101),
  bar("18T15:35", 101, 110),
  bar("18T21:00", 130),
];
const tech = [
  bar("14T14:30", 50),
  bar("18T14:30", 100),
  bar("18T15:25", 103),
  bar("18T15:30", 103, 102),
];
const now = new Date("2026-12-18T15:38:00Z");

describe("sector rotation windows", () => {
  it("uses the matching historical trading open for 3M, 6M and YTD with a common intraday mark", () => {
    const result = buildRotation(
      { SPY: spy, XLK: tech, MU: tech, STX: spy },
      now,
      [{ id: "memory", name: "Memory", symbols: ["MU", "STX"] }],
      {
        SPY: { "2026-09-18": 100, "2026-06-18": 80, "2026-01-02": 90 },
        XLK: { "2026-09-18": 95, "2026-06-18": 85, "2026-01-02": 90 },
        MU: { "2026-09-18": 95, "2026-06-17": 85, "2026-01-02": 90 },
        STX: { "2026-09-18": 110, "2026-06-18": 90, "2026-01-02": 90 },
      },
    );
    expect(result.extended).toBe(true);
    expect(result.windows["3m"].start).toBe("2026-09-18T13:30:00.000Z");
    expect(result.windows["3m"].themes[0]).toMatchObject({
      beating: 1,
      priced: 2,
    });
    expect(result.windows["6m"].through).toBe(result.windows.day.through);
    expect(result.windows["6m"].rows[0].spread).toBeCloseTo(
      (102 / 85 - 101 / 80) * 100,
    );
    expect(result.windows["6m"].themes).toEqual([]);
    expect(result.windows.ytd.start).toBe("2026-01-02T14:30:00.000Z");
    expect(result.windows.ytd.spy).toBeCloseTo((101 / 90 - 1) * 100);
  });
  it("clamps trailing months and advances past weekends and market holidays", () => {
    const { windows } = buildRotation({}, new Date("2026-11-30T18:00:00Z"));
    expect(windows["3m"].start).toBe("2026-08-31T13:30:00.000Z");
    expect(windows["6m"].start).toBe("2026-06-01T13:30:00.000Z");
    expect(
      buildRotation({}, new Date("2026-12-19T12:00:00Z")).windows.ytd.start,
    ).toBe("2026-01-02T14:30:00.000Z");
    expect(
      buildRotation({}, new Date("2026-12-21T18:00:00Z")).windows["6m"].start,
    ).toBe("2026-06-22T13:30:00.000Z");
  });
  it("uses the first trading open of the month and the latest matched close for ETFs and themes", () => {
    const { windows } = buildRotation(
      {
        SPY: [bar("01T14:30", 80), ...spy],
        XLK: [bar("01T14:30", 60), ...tech],
        MU: [bar("01T14:30", 60), ...tech],
        STX: [bar("01T14:30", 100), ...spy],
        XLE: tech,
      },
      now,
      [{ id: "memory", name: "Memory", symbols: ["MU", "STX"] }],
    );
    expect(windows.month.start).toBe("2026-12-01T14:30:00.000Z");
    expect(windows.month.through).toBe(windows.day.through);
    expect(windows.month.spy).toBeCloseTo(26.25);
    expect(windows.month.rows).toHaveLength(1);
    expect(windows.month.rows[0].spread).toBeCloseTo(43.75);
    expect(windows.month.themes[0].change).toBeCloseTo(35.5);
    expect(windows.month.themes[0].spread).toBeCloseTo(9.25);
    expect(windows.month.themes[0].beating).toBe(1);
  });
  it("rolls the month at the first open after a holiday, independently of the week", () => {
    const before = buildRotation({}, new Date("2026-01-02T14:29:00Z"));
    const after = buildRotation({}, new Date("2026-01-02T14:40:00Z"));
    expect(before.windows.month.start).toBe("2025-12-01T14:30:00.000Z");
    expect(after.windows.month.start).toBe("2026-01-02T14:30:00.000Z");
    expect(after.windows.week.start).toBe("2025-12-29T14:30:00.000Z");
  });
  it("counts each theme member once and excludes reference benchmarks and archived baskets", () => {
    const theme = {
      kind: "theme",
      id: "memory",
      name: "Memory",
      symbols: ["MU", "mu", "STX", "DRAM", "SPY"],
      items: [{ ticker: "DRAM", role: "benchmark" }],
    } as CoverageSector;
    expect(
      rotationBaskets([
        theme,
        { ...theme, kind: "sector" },
        { ...theme, archivedAt: "2026-01-01" },
      ]),
    ).toEqual([{ id: "memory", name: "Memory", symbols: ["MU", "STX"] }]);
  });
  it("equal-weights matching bars, calculates breadth and omits thin samples", () => {
    const { windows } = buildRotation(
      { SPY: spy, MU: tech, STX: spy, SNDK: [tech[1]] },
      now,
      [
        { id: "memory", name: "Memory", symbols: ["MU", "STX", "SNDK"] },
        { id: "thin", name: "Thin", symbols: ["MU", "SNDK"] },
        {
          id: "missing",
          name: "Missing",
          symbols: ["MU", "STX", "A", "B", "C"],
        },
      ],
    );
    expect(windows.day.themes).toHaveLength(1);
    expect(windows.day.themes[0]).toMatchObject({
      name: "Memory",
      priced: 2,
      total: 3,
      beating: 1,
      leader: "MU",
    });
    expect(windows.day.themes[0].change).toBeCloseTo(1.5);
    expect(windows.day.themes[0].spread).toBeCloseTo(0.5);
    expect(windows.opening.themes[0].change).toBeCloseTo(2.5);
    expect(windows.week.themes[0].spread).toBeCloseTo(
      windows.week.themes[0].change - windows.week.spy!,
    );
    expect(windows.closing.themes).toEqual([]);
  });
  it("aligns both prices to completed bars and excludes missing or unstarted comparisons", () => {
    const { windows } = buildRotation(
      { SPY: spy, XLK: tech, XLE: [tech[1]] },
      now,
    );
    expect(windows.day.through).toBe("2026-12-18T15:35:00.000Z");
    expect(windows.day.rows).toHaveLength(1);
    expect(windows.day.rows[0].spread).toBeCloseTo(1);
    expect(windows.opening.rows[0].spread).toBeCloseTo(1);
    expect(windows.midday.rows[0].change).toBeCloseTo((102 / 103 - 1) * 100);
    expect(windows.closing.through).toBeNull();
    expect(windows.week.rows[0].spread).toBeCloseTo(
      (102 / 50 - 101 / 90) * 100,
    );
  });
  it("uses the prior trading session before the open and respects early closes and holidays", () => {
    const { session, windows } = buildRotation(
      {},
      new Date("2026-11-30T13:00:00Z"),
    );
    expect(session).toBe("2026-11-27");
    expect(windows.closing.start).toBe("2026-11-27T17:00:00.000Z");
    expect(windows.day.end).toBe("2026-11-27T18:00:00.000Z");
    expect(
      buildRotation({}, new Date("2026-09-08T17:00:00Z")).windows.week.start,
    ).toBe("2026-09-08T13:30:00.000Z");
  });
});
