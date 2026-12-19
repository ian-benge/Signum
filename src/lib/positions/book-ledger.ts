import { format, parseISO, subDays, subMonths } from "date-fns";
import { closedLotChicagoDate } from "./closed-window";
import { notional, positionFees, signedPricePnl } from "./math";
import type { PortfolioPoint, PositionRecord } from "./types";
import type { BookPnlWindow } from "./value-privacy";

type ClosedLot = Pick<
  PositionRecord,
  | "closeDate"
  | "closedAt"
  | "side"
  | "quantity"
  | "multiplier"
  | "entryPrice"
  | "closePrice"
  | "fees"
  | "assetType"
>;

export type BookLedger = {
  through: string;
  accountFees: number;
  days: Array<{
    date: string;
    closedCount: number;
    winCount: number;
    lossCount: number;
    winnerPnl: number;
    loserPnl: number;
    gross: number;
    fees: number;
    cost: number;
    optionsOnly: boolean;
  }>;
};

const calendarFormat = "yyyy-MM-dd";

export function bookWindowStart(window: BookPnlWindow, through: string) {
  if (window === "max") return undefined;
  if (window === "1d") return through;
  if (window === "ytd") return `${through.slice(0, 4)}-01-01`;
  const date = parseISO(through);
  return format(
    window === "1w" ? subDays(date, 7) : subMonths(date, window === "1m" ? 1 : 3),
    calendarFormat,
  );
}

export function buildBookLedger(
  lots: Iterable<ClosedLot>,
  accountFees: number,
  through: string,
): BookLedger {
  const daily = new Map<string, BookLedger["days"][number]>();
  for (const lot of lots) {
    const date = closedLotChicagoDate(lot);
    if (!date || date > through) continue;
    const gross = signedPricePnl(
      lot.closePrice,
      lot.entryPrice,
      lot.quantity,
      lot.multiplier,
      lot.side,
    );
    const units = notional(lot.quantity, lot.multiplier);
    if (gross == null || units == null) continue;
    const fees = positionFees(lot);
    const net = gross - fees;
    const day = daily.get(date) ?? {
      date,
      closedCount: 0,
      winCount: 0,
      lossCount: 0,
      winnerPnl: 0,
      loserPnl: 0,
      gross: 0,
      fees: 0,
      cost: 0,
      optionsOnly: true,
    };
    day.closedCount += 1;
    if (net > 0) {
      day.winCount += 1;
      day.winnerPnl += net;
    } else if (net < 0) {
      day.lossCount += 1;
      day.loserPnl += net;
    }
    day.gross += gross;
    day.fees += fees;
    day.cost += lot.entryPrice * units;
    day.optionsOnly &&= lot.assetType === "option";
    daily.set(date, day);
  }
  return {
    through,
    accountFees,
    days: [...daily.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export function bookLedgerDays(ledger: BookLedger, window: BookPnlWindow) {
  const start = bookWindowStart(window, ledger.through);
  return start ? ledger.days.filter((day) => day.date >= start) : ledger.days;
}

export function realizedLedgerSeries(
  ledger: BookLedger,
  window: BookPnlWindow,
): PortfolioPoint[] {
  let cumulative = 0;
  return bookLedgerDays(ledger, window).map((day) => {
    const dayPnl = day.gross - day.fees;
    cumulative += dayPnl;
    return {
      date: day.date,
      dayPnl,
      cumulativePnl: cumulative,
      openCount: 0,
      events: [],
      carried: [],
      leader: null,
    };
  });
}
