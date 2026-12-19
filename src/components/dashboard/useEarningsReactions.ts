import { useEffect, useState } from "react";
import { pollWhileVisible } from "@/lib/dashboard/visible-poll";
import {
  reactionWindow,
  type EarningsReaction,
} from "@/lib/market-data/earnings/reaction-window";
import type { EarningsCalendarEvent } from "@/lib/market-data/earnings/types";
import type { EarningsHistorySnapshot } from "@/lib/market-data/earnings/history-types";

type Values = Record<string, EarningsReaction>;

export function useEarningsReactions(
  events: EarningsCalendarEvent[],
  history: EarningsHistorySnapshot | null,
  today: string,
) {
  const [values, setValues] = useState<Values>({});
  const groups: Record<string, Record<string, string>> = {};
  const records = [
    ...(history?.quarters ?? []).map((row) => ({
      ...row,
      ticker: history!.ticker,
    })),
    ...events,
  ];
  for (const row of records) {
    if (
      !row.reportDate ||
      row.reportDate > today ||
      row.reaction?.state === "closed"
    )
      continue;
    const group = (groups[row.ticker] ??= {});
    if (!group[row.reportDate] || row.session !== "unknown")
      group[row.reportDate] = row.session;
  }
  const key = JSON.stringify(groups);
  useEffect(() => {
    const batches = Object.entries(JSON.parse(key) as typeof groups);
    if (!batches.length) return;
    const settled = new Set<string>();
    const retry = new Map<string, number>();

    return pollWhileVisible(async (signal) => {
      let cursor = 0;
      async function worker() {
        while (!signal.aborted && cursor < batches.length) {
          const [ticker, dates] = batches[cursor++];
          const params = new URLSearchParams({ ticker });
          const requested = Object.keys(dates).filter(
            (day) =>
              !settled.has(ticker + ":" + day) &&
              (retry.get(ticker + ":" + day) ?? 0) <= Date.now(),
          );
          if (!requested.length) continue;
          for (const day of requested)
            params.append("event", day + ":" + dates[day]);
          let results: Values = {};
          try {
            const response = await fetch(
              "/api/dashboard/earnings/reactions?" + params,
              {
                cache: "no-store",
                signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
              },
            );
            if (response.ok) results = await response.json();
          } catch {
            /* Retry an unavailable quote without substituting a price. */
          }
          if (signal.aborted) return;
          const updates: Values = {};
          const clear: string[] = [];
          for (const day of requested) {
            const id = ticker + ":" + day;
            const value = results[day];
            if (value?.state === "closed") settled.add(id);
            if (value) {
              updates[id] = value;
            } else {
              const close = reactionWindow(day, "amc")!.close;
              // Don't keep a stale Live badge after an outage or the closing bell.
              clear.push(id);
              retry.set(
                id,
                Date.now() + (Date.now() > close + 86400000 ? 900000 : 60000),
              );
            }
          }
          setValues((previous) => {
            const next = { ...previous, ...updates };
            for (const id of clear) delete next[id];
            return next;
          });
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(batches.length, 4) }, worker),
      );
    }, 15000);
  }, [key]);
  return values;
}
