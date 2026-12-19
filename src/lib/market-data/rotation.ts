import {
  chicagoDateString,
  isUsEquityTradingDay,
  scheduledInstant,
  sessionTimingFor,
} from "@/lib/scheduling/chicago-schedule";
import { SECTOR_ETFS } from "./universe";
import type { CoverageSector } from "@/lib/watchlists/types";
import { toCanonicalSymbol } from "./earnings/symbols";

export const rotationSectors = SECTOR_ETFS.filter((ticker) => ticker !== "SMH");
export type RotationPeriod =
  | "day"
  | "opening"
  | "midday"
  | "closing"
  | "week"
  | "month"
  | "3m"
  | "6m"
  | "ytd";
export type RotationRow = { ticker: string; change: number; spread: number };
export type RotationBasket = { id: string; name: string; symbols: string[] };
export type ThemeRotationRow = {
  id: string;
  name: string;
  change: number;
  spread: number;
  priced: number;
  total: number;
  beating: number;
  leader: string;
};

export function rotationBaskets(sectors: CoverageSector[]): RotationBasket[] {
  return sectors
    .filter((s) => s.kind === "theme" && !s.archivedAt)
    .map((sector) => {
      const benchmarks = new Set(
        sector.items
          .filter((item) => item.role === "benchmark")
          .map((item) => toCanonicalSymbol(item.ticker)),
      );
      const members = sector.symbols
        .map(toCanonicalSymbol)
        .filter(
          (ticker): ticker is string =>
            !!ticker && ticker !== "SPY" && !benchmarks.has(ticker),
        );
      return {
        id: sector.id,
        name: sector.name,
        symbols: [...new Set(members)],
      };
    });
}

function rankBaskets(
  baskets: RotationBasket[],
  change: (ticker: string) => number | null,
  spy: number,
) {
  return baskets
    .flatMap(({ id, name, symbols }) => {
      const members = symbols.flatMap((ticker) => {
        const value = change(ticker);
        return value == null ? [] : [{ ticker, value }];
      });
      // A thin sample can turn a single outlier into an apparent theme move.
      if (members.length < 2 || members.length * 2 < symbols.length) return [];
      const mean =
        members.reduce((sum, member) => sum + member.value, 0) / members.length;
      const leader = members.reduce((best, member) =>
        member.value > best.value ? member : best,
      );
      return [
        {
          id,
          name,
          change: mean,
          spread: mean - spy,
          priced: members.length,
          total: symbols.length,
          beating: members.filter((member) => member.value > spy).length,
          leader: leader.ticker,
        },
      ];
    })
    .sort((a, b) => b.spread - a.spread || a.name.localeCompare(b.name));
}
type Bar = { barStart: string; open: number; close: number };
export type RotationDailyOpens = Record<string, Record<string, number>>;
type Prices = Map<number, Bar>;
export type RotationWindow = {
  start: string;
  end: string;
  through: string | null;
  spy: number | null;
  rows: RotationRow[];
  themes: ThemeRotationRow[];
};
export type RotationSnapshot = {
  session: string;
  observedAt: string;
  themeCount: number;
  extended: boolean;
  windows: Record<RotationPeriod, RotationWindow>;
};

const FIVE_MINUTES = 300_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();

export function rotationSchedule(now: Date) {
  let sessionDay = scheduledInstant(chicagoDateString(now), 12, 0).getTime();
  const openOf = (ms: number) =>
    scheduledInstant(chicagoDateString(new Date(ms)), 8, 30).getTime();
  while (
    !isUsEquityTradingDay(new Date(sessionDay)) ||
    openOf(sessionDay) > now.getTime()
  )
    sessionDay -= DAY;
  const session = chicagoDateString(new Date(sessionDay));
  const open = openOf(sessionDay);
  const close = sessionTimingFor(
    session,
    "close_postmarket",
  ).sessionCloseAt.getTime();
  const mondayOffset = (new Date(sessionDay).getUTCDay() + 6) % 7;
  function firstOpen(day: number) {
    while (!isUsEquityTradingDay(new Date(day))) day += DAY;
    return openOf(day);
  }
  const weekOpen = firstOpen(sessionDay - mondayOffset * DAY);
  const monthOpen = firstOpen(
    scheduledInstant(session.slice(0, 7) + "-01", 12, 0).getTime(),
  );
  const [year, month, date] = session.split("-").map(Number);
  function trailingOpen(months: number) {
    const first = new Date(Date.UTC(year, month - 1 - months, 1));
    const lastDate = new Date(
      Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
    ).getUTCDate();
    return firstOpen(
      first.getTime() + (Math.min(date, lastDate) - 1) * DAY + 18 * HOUR,
    );
  }
  const threeMonthOpen = trailingOpen(3);
  const sixMonthOpen = trailingOpen(6);
  const yearOpen = firstOpen(
    scheduledInstant(session.slice(0, 4) + "-01-01", 12, 0).getTime(),
  );
  return {
    session,
    open,
    close,
    weekOpen,
    monthOpen,
    threeMonthOpen,
    sixMonthOpen,
    yearOpen,
  };
}

export function buildRotation(
  series: Record<string, Bar[]>,
  now: Date,
  baskets: RotationBasket[] = [],
  dailyOpens?: RotationDailyOpens,
): RotationSnapshot {
  const {
    session,
    open,
    close,
    weekOpen,
    monthOpen,
    threeMonthOpen,
    sixMonthOpen,
    yearOpen,
  } = rotationSchedule(now);
  const prices = new Map<string, Prices>();
  for (const [ticker, bars] of Object.entries(series)) {
    const byTime: Prices = new Map();
    for (const bar of bars) {
      const time = Date.parse(bar.barStart);
      if (
        time % FIVE_MINUTES === 0 &&
        Number.isFinite(bar.open) &&
        bar.open > 0 &&
        Number.isFinite(bar.close) &&
        bar.close > 0
      )
        byTime.set(time, bar);
    }
    prices.set(ticker, byTime);
  }
  const benchmark = prices.get("SPY");
  function window(
    start: number,
    end: number,
    useOpeningPrice: boolean,
    allowDailyOpen = false,
  ): RotationWindow {
    const windowEnd = Math.min(
      end,
      Math.floor(now.getTime() / FIVE_MINUTES) * FIVE_MINUTES,
    );
    // All windows require a closing mark from the selected session.
    const earliest = Math.max(start, open);
    let last = windowEnd - FIVE_MINUTES;
    while (last >= earliest && !benchmark?.has(last)) last -= FIVE_MINUTES;
    const result: RotationWindow = {
      start: iso(start),
      end: iso(end),
      through: null,
      spy: null,
      rows: [],
      themes: [],
    };
    if (last < earliest) return result;
    const baselineDate = allowDailyOpen
      ? chicagoDateString(new Date(start))
      : null;
    function change(ticker: string) {
      const bars = prices.get(ticker);
      const base = useOpeningPrice
        ? (bars?.get(start)?.open ??
          (baselineDate ? dailyOpens?.[ticker]?.[baselineDate] : undefined))
        : bars?.get(start - FIVE_MINUTES)?.close;
      const mark = bars?.get(last)?.close;
      return base && mark ? (mark / base - 1) * 100 : null;
    }
    const spy = change("SPY");
    if (spy == null) return result;
    const rows = rotationSectors
      .flatMap((ticker) => {
        const value = change(ticker);
        return value == null
          ? []
          : [{ ticker, change: value, spread: value - spy }];
      })
      .sort((a, b) => b.spread - a.spread || a.ticker.localeCompare(b.ticker));
    return {
      ...result,
      through: iso(last + FIVE_MINUTES),
      spy,
      rows,
      themes: rankBaskets(baskets, change, spy),
    };
  }
  return {
    session,
    observedAt: now.toISOString(),
    themeCount: baskets.length,
    extended: dailyOpens != null,
    windows: {
      day: window(open, close, true),
      opening: window(open, open + HOUR, true),
      midday: window(open + HOUR, close - HOUR, false),
      closing: window(close - HOUR, close, false),
      week: window(weekOpen, close, true),
      month: window(monthOpen, close, true),
      "3m": window(threeMonthOpen, close, true, true),
      "6m": window(sixMonthOpen, close, true, true),
      ytd: window(yearOpen, close, true, true),
    },
  };
}
