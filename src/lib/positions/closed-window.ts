import { historyLookbackStart } from "@/lib/brokerage/history-lookback";
import { chicagoDateString } from "@/lib/scheduling/chicago-schedule";
import type { PositionRecord, PositionStatus } from "./types";

/** Past (closed) lots on the Positions desk. Open lots are never age-capped. */
export const CLOSED_POSITIONS_LOOKBACK = "1m" as const;

export function positionNameKey(row: { ticker: string; side: string }): string {
  return `${row.ticker.trim().toUpperCase()}:${row.side}`;
}

export function closedLotChicagoDate(row: {
  closeDate: string | null;
  closedAt: string | null;
}): string | null {
  if (row.closeDate && /^\d{4}-\d{2}-\d{2}/.test(row.closeDate)) {
    return row.closeDate.slice(0, 10);
  }
  if (row.closedAt) {
    const parsed = new Date(row.closedAt);
    if (!Number.isNaN(parsed.getTime())) return chicagoDateString(parsed);
  }
  return null;
}

export function isClosedWithinLookback(
  row: { closeDate: string | null; closedAt: string | null },
  now = new Date(),
): boolean {
  const start = historyLookbackStart(CLOSED_POSITIONS_LOOKBACK, now);
  if (!start) return true;
  const close = closedLotChicagoDate(row);
  return close != null && close >= start;
}

/**
 * Open lots always. Closed lots from the last month. Closed fills that share
 * ticker+side with a still-open lot stay even when older than one month.
 */
export function filterLotsForDeskView<
  T extends {
    ticker: string;
    side: string;
    status: PositionStatus;
    closeDate: string | null;
    closedAt: string | null;
  },
>(
  lots: readonly T[],
  options: { includePastClosed?: boolean; now?: Date } = {},
): T[] {
  const includePastClosed = options.includePastClosed !== false;
  const now = options.now ?? new Date();
  const open = lots.filter((row) => row.status === "open");
  const openKeys = new Set(open.map(positionNameKey));
  const closed = lots.filter((row) => row.status === "closed");
  const keptClosed = closed.filter(
    (row) =>
      openKeys.has(positionNameKey(row)) ||
      (includePastClosed && isClosedWithinLookback(row, now)),
  );
  return [...open, ...keptClosed];
}

export function isOpenRelatedClosedLot(
  row: PositionRecord,
  openKeys: ReadonlySet<string>,
): boolean {
  return row.status === "closed" && openKeys.has(positionNameKey(row));
}
