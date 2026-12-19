import { describe, expect, it } from "vitest";
import {
  parseBankOfCanadaSchedule,
  parseBankOfEnglandSchedule,
  parseBeaSchedule,
  parseBlsSchedule,
  parseCensusSchedule,
  parseFedSchedule,
} from "./official-catalysts";

describe("official US release schedules", () => {
  it("uses Eastern time, including daylight saving, for BLS's published releases", () => {
    const entry = (date: string) =>
      "BEGIN:VEVENT\r\n" +
      `DTSTART;TZID=US-Eastern:${date}T083000\r\n` +
      "SUMMARY:Employment Situation\r\nEND:VEVENT";
    expect(
      parseBlsSchedule(`${entry("20270108")}\n${entry("20270702")}`).map(
        (event) => event.scheduledAt,
      ),
    ).toEqual(["2027-01-08T13:30:00.000Z", "2027-07-02T12:30:00.000Z"]);
  });

  it("reads official BEA and Census release dates", () => {
    const bea =
      'Year 2026<table><tr><td><div class="release-date">December 23</div>' +
      '<small>8:30 AM</small></td><td class="release-title">Personal Income and Outlays</td></tr></table>';
    expect(parseBeaSchedule(bea)[0]).toMatchObject({
      title: "Personal Income and Outlays",
      scheduledAt: "2026-12-23T13:30:00.000Z",
    });
    expect(
      parseCensusSchedule(
        '<tr><td><a>Construction Spending</a></td><td sorttable_customkey="202701041000">January 4</td></tr>',
      )[0],
    ).toMatchObject({
      title: "Construction Spending",
      scheduledAt: "2027-01-04T15:00:00.000Z",
    });
  });

  it("shows scheduled Fed decisions without treating the strategy meeting as a rate decision", () => {
    const row = (month: string, dates: string, note = "") =>
      '<div class="row fomc-meeting">' +
      `<div class="fomc-meeting__month"><strong>${month}</strong></div>` +
      `<div class="fomc-meeting__date">${dates}</div>${note}</div>`;
    expect(
      parseFedSchedule(
        "2027 FOMC Meetings" +
          row("January", "26-27") +
          row("October", "26-27", "<p>Monetary Policy Strategy Meeting</p>"),
      ),
    ).toMatchObject([
      {
        title: "FOMC policy decision",
        scheduledAt: "2027-01-27T19:00:00.000Z",
      },
    ]);
  });

  it("labels UK and Canadian policy releases with their markets and local release times", () => {
    expect(
      parseBankOfEnglandSchedule(
        "<h2>2027 confirmed dates</h2><table>" +
          "<tr><td>Thursday&nbsp;18 March</td><td>MPC Summary</td></tr></table>",
      )[0],
    ).toMatchObject({
      country: "GBP",
      scheduledAt: "2027-03-18T12:00:00.000Z",
    });
    expect(
      parseBankOfCanadaSchedule(
        "<caption>Schedule for 2027</caption>" +
          "<tr><td>January&nbsp;27</td><td>Interest rate announcement</td></tr></table>",
      )[0],
    ).toMatchObject({
      country: "CAD",
      scheduledAt: "2027-01-27T14:45:00.000Z",
    });
  });
});
