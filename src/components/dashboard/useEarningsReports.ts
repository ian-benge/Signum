import { useEffect, useState } from "react";
import { pollWhileVisible } from "@/lib/dashboard/visible-poll";
import type {
  EarningsWeek,
  EarningsLookup,
} from "@/lib/market-data/earnings/reports";

function useReports<T>(params: string, delay: number, interval: number) {
  const [result, setResult] = useState<{
    params: string;
    value: T | null;
    failed?: boolean;
  } | null>(null);
  useEffect(() => {
    if (!params) return;
    return pollWhileVisible(
      async (signal) => {
        try {
          const response = await fetch("/api/dashboard/earnings?" + params, {
            signal: AbortSignal.any([signal, AbortSignal.timeout(16000)]),
          });
          if (!response.ok) throw new Error("Earnings unavailable");
          const value = (await response.json()) as T | null;
          if (!signal.aborted) setResult({ params, value });
        } catch {
          if (!signal.aborted)
            setResult((old) => ({
              params,
              value: old?.params === params ? old.value : null,
              failed: true,
            }));
        }
      },
      interval,
      delay,
    );
  }, [params, delay, interval]);
  return result?.params === params ? result : null;
}

export function useEarningsWeek(week: string, current: boolean) {
  return useReports<EarningsWeek>(
    week ? "week=" + week : "",
    0,
    current ? 60_000 : 300_000,
  );
}

export function useEarningsReports(
  week: string,
  query: string,
  current: ReturnType<typeof useEarningsWeek> | undefined,
) {
  const listings = useReports<string[]>("listings=nasdaq", 0, 60 * 60_000);
  const other = useEarningsWeek(current === undefined ? week : "", false);
  const calendar = current === undefined ? other : current;
  const search = useReports<EarningsLookup>(
    query ? "q=" + encodeURIComponent(query) : "",
    350,
    300_000,
  );
  return {
    listings: listings?.value,
    listingsLoading: !listings,
    listingsFailed: listings?.failed,
    week: calendar?.value,
    weekLoading: !calendar,
    partial: calendar?.failed || calendar?.value?.partial,
    lookup: search?.value,
    searching: Boolean(query && !search),
    searchFailed: search?.failed,
  };
}
