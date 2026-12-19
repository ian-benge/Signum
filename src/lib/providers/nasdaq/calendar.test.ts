import { describe, expect, it, vi } from "vitest";
import { applyCalendarPrints } from "@/lib/market-data/catalyst-calendar";
import { catalystFigures } from "@/lib/market-data/catalyst-prints";
import { fetchNasdaqDay, parseNasdaqDay } from "./calendar";

const now = new Date("2026-12-18T14:00:00Z");
const row = {
  country: "United States",
  gmt: "08:30",
  eventName: "Initial Jobless Claims",
  consensus: "195K",
  actual: "181K",
  previous: "193K",
};
const payload = { data: { rows: [row] } };
const [event] = parseNasdaqDay("2026-12-17", payload, now);

describe("Nasdaq economic calendar", () => {
  it("requests the correct day and handles daylight saving time", async () => {
    const request = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json(payload));
    try {
      const [winter] = await fetchNasdaqDay("2026-12-17");
      expect(request.mock.calls[0][0]).toContain("date=2026-12-18");
      expect(winter.scheduledAt).toBe("2026-12-17T13:30:00.000Z");
      const [summer] = parseNasdaqDay(
        "2026-06-04",
        { data: { rows: [{ ...row, gmt: "07:30" }] } },
        now,
      );
      expect(summer.scheduledAt).toBe("2026-06-04T12:30:00.000Z");
    } finally {
      request.mockRestore();
    }
  });

  it("skips invalid rows and suppresses premature or empty prints", () => {
    const rows = [
      row,
      { ...row, gmt: "All Day" },
      { ...row, consensus: " ", actual: "&nbsp;", previous: "" },
    ];
    const result = parseNasdaqDay("2026-12-23", { data: { rows } }, now);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      country: "USD",
      consensus: "195K",
      actual: undefined,
    });
  });

  it("uses consensus to distinguish same-time prints without guessing a period", () => {
    const monthly = {
      ...event,
      title: "CPI",
      actual: "0.3%",
      consensus: "0.2%",
    };
    const annual = { ...monthly, actual: "3.7%", consensus: "3.6%" };
    const scheduled = { ...monthly, title: "CPI m/m", actual: undefined };
    expect(applyCalendarPrints([scheduled], [annual, monthly])[0].actual).toBe(
      "0.3%",
    );
    expect(
      applyCalendarPrints(
        [{ ...scheduled, consensus: null }],
        [annual, monthly],
      )[0].actual,
    ).toBeUndefined();
    const yearly = {
      ...scheduled,
      title: "CPI y/y",
      consensus: "3.6%",
      previous: "3.5%",
    };
    expect(
      applyCalendarPrints([scheduled, yearly], [monthly]).map((e) => e.actual),
    ).toEqual(["0.3%", undefined]);
    expect(
      applyCalendarPrints(
        [scheduled, { ...scheduled, title: "CPI y/y" }],
        [monthly],
      ).map((e) => e.actual),
    ).toEqual([undefined, undefined]);
  });
});

describe("calendar figures", () => {
  it("shows only the forecast before the scheduled instant and preserves units", () => {
    const release = { ...event, actual: 2.5, consensus: 2, units: "%" };
    const at = Date.parse(event.scheduledAt);
    expect(catalystFigures(release, at - 1)).toEqual({
      actual: undefined,
      estimate: "2%",
    });
    expect(catalystFigures(release, at)).toEqual({
      actual: "2.5%",
      estimate: "2%",
    });
  });
});
