"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { pollWhileVisible } from "@/lib/dashboard/visible-poll";
import {
  EARNINGS_REFRESH_MS,
  type EarningsCalendarSnapshot,
} from "@/lib/market-data/earnings/types";
import { mondayOfChicagoWeek } from "@/lib/market-data/earnings/window";
import { chicagoDateString } from "@/lib/scheduling/chicago-schedule";
import { useEarningsWeek } from "./useEarningsReports";

// Keep the current week available to Market Pulse even while browsing another week.
function useCurrentEarnings() {
  const [data, setData] = useState<EarningsCalendarSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const now = new Date();
  const today = chicagoDateString(now);
  const monday = mondayOfChicagoWeek(today);
  const calendar = useEarningsWeek(monday, true);
  useEffect(() => {
    return pollWhileVisible(async (signal) => {
      try {
        const response = await fetch("/api/market/earnings", {
          cache: "no-store",
          signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
        });
        if (signal.aborted) return;
        if (!response.ok) {
          setFetchError(
            `Earnings calendar unavailable (${response.status}). No fixture values were substituted.`,
          );
          return;
        }
        const next = (await response.json()) as EarningsCalendarSnapshot;
        if (signal.aborted) return;
        setData(next);
        setFetchError(null);
      } catch {
        if (!signal.aborted) {
          setFetchError(
            "Earnings calendar unavailable. Status unknown. No fixture values were substituted.",
          );
        }
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }, EARNINGS_REFRESH_MS);
  }, []);
  return { data, loading, fetchError, today, monday, calendar, now };
}

const EarningsContext = createContext<ReturnType<
  typeof useCurrentEarnings
> | null>(null);

export function DashboardEarningsProvider({
  children,
}: {
  children: ReactNode;
}) {
  const value = useCurrentEarnings();
  return (
    <EarningsContext.Provider value={value}>
      {children}
    </EarningsContext.Provider>
  );
}

export function useDashboardEarnings() {
  const value = useContext(EarningsContext);
  if (!value) throw new Error("Dashboard earnings provider is missing");
  return value;
}
