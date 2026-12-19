import { fromZonedTime } from "date-fns-tz";
import { positionUnderlying } from "@/lib/positions/option-symbol";
import {
  CHICAGO_TZ,
  chicagoDateString,
} from "@/lib/scheduling/chicago-schedule";
import { isNyseEarlyCloseDay } from "@/lib/scheduling/nyse-early-close";
import type { Report } from "./reports";
import { toCanonicalSymbol } from "./symbols";
import { addCalendarDays, mondayOfChicagoWeek } from "./window";

type ScheduledReport = Pick<
  Report,
  "ticker" | "reportDate" | "session" | "epsActual" | "revenueActual"
>;

/** Keep the calendar's listing, size and search filters out of book risk. */
export function remainingBookEarnings(
  tickers: string[],
  reports: ScheduledReport[],
  now: Date,
) {
  const held = new Set(
    tickers.map((t) => toCanonicalSymbol(positionUnderlying(t))),
  );
  const today = chicagoDateString(now);
  const monday = mondayOfChicagoWeek(today);
  const sunday = addCalendarDays(monday, 6);
  const open = fromZonedTime(today + "T08:30:00", CHICAGO_TZ);
  const close = fromZonedTime(
    today + (isNyseEarlyCloseDay(today) ? "T12:00:00" : "T15:00:00"),
    CHICAGO_TZ,
  );
  const pending = new Map<string, ScheduledReport>();
  const reported = new Set<string>();
  for (const row of reports) {
    const ticker = toCanonicalSymbol(row.ticker);
    if (!ticker || !held.has(ticker) || row.reportDate > sunday) continue;
    if (
      row.reportDate <= today &&
      (row.epsActual != null || row.revenueActual != null)
    ) {
      if (row.reportDate >= monday) reported.add(ticker);
      continue;
    }
    if (row.reportDate < today) continue;
    const previous = pending.get(ticker);
    if (
      !previous ||
      row.reportDate < previous.reportDate ||
      (row.reportDate === previous.reportDate && row.session !== "unknown")
    ) {
      pending.set(ticker, { ...row, ticker });
    }
  }
  const order = { bmo: 0, during: 1, amc: 2, unknown: 3 };
  return [...pending.values()]
    .filter(
      (row) =>
        !reported.has(row.ticker) &&
        (row.reportDate !== today ||
          !(
            (row.session === "bmo" && now >= open) ||
            (row.session === "during" && now >= close)
          )),
    )
    .sort(
      (a, b) =>
        a.reportDate.localeCompare(b.reportDate) ||
        order[a.session] - order[b.session] ||
        a.ticker.localeCompare(b.ticker),
    );
}
