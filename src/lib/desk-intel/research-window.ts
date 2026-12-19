import { fromZonedTime } from "date-fns-tz";
import {
  chicagoDateString,
  CHICAGO_TZ,
  isUsEquityTradingDay,
  sessionTimingFor,
} from "@/lib/scheduling/chicago-schedule";

export function researchSession(now: Date) {
  // Include overnight earnings and Friday's after-close releases on Mondays.
  const day = new Date(now);
  if (now < fromZonedTime(chicagoDateString(now) + "T03:00:00", CHICAGO_TZ))
    day.setUTCDate(day.getUTCDate() - 1);
  while (!isUsEquityTradingDay(day)) day.setUTCDate(day.getUTCDate() - 1);
  const date = chicagoDateString(day);
  const prior = fromZonedTime(date + "T12:00:00", CHICAGO_TZ);
  do {
    prior.setUTCDate(prior.getUTCDate() - 1);
  } while (!isUsEquityTradingDay(prior));
  return {
    date,
    since: sessionTimingFor(
      chicagoDateString(prior),
      "close_postmarket",
    ).sessionCloseAt.toISOString(),
  };
}
