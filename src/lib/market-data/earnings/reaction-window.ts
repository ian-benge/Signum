import { fromZonedTime } from "date-fns-tz";
import {
  isUsEquityTradingDay,
  NEW_YORK_TZ,
} from "@/lib/scheduling/chicago-schedule";
import { isNyseEarlyCloseDay } from "@/lib/scheduling/nyse-early-close";
import type { EarningsSession } from "./types";
import { addCalendarDays } from "./window";

export type EarningsReaction = {
  date: string;
  session: EarningsSession;
  percent: number;
  state: "live" | "delayed" | "closed";
  asOf?: string;
};

function tradingDay(date: string) {
  return isUsEquityTradingDay(new Date(date + "T17:00:00Z"));
}

export function reactionWindow(report: string, session: EarningsSession) {
  if (session === "unknown") return null;
  let date = session === "amc" ? addCalendarDays(report, 1) : report;
  while (!tradingDay(date)) date = addCalendarDays(date, 1);
  let baseline = addCalendarDays(date, -1);
  while (!tradingDay(baseline)) baseline = addCalendarDays(baseline, -1);
  const open = fromZonedTime(date + "T09:30:00", NEW_YORK_TZ).getTime();
  const close = fromZonedTime(
    date + (isNyseEarlyCloseDay(date) ? "T13:00:00" : "T16:00:00"),
    NEW_YORK_TZ,
  ).getTime();
  return { baseline, date, open, close };
}

export function priceReturn(
  base: number | undefined,
  price: number | undefined,
) {
  if (
    !base ||
    !price ||
    base <= 0 ||
    price <= 0 ||
    !Number.isFinite(base) ||
    !Number.isFinite(price)
  )
    return null;
  return Math.round(((price - base) / base) * 10000) / 100;
}
