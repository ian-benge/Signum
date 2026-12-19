"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { useHideValues, usePositionsPrivacy } from "./privacy-context";
import {
  CLOSED_HISTORY_PAGE_SIZE,
  type ClosedTradeHistoryPage,
} from "@/lib/positions/closed-history";
import { displayPositionTicker } from "@/lib/positions/option-symbol";
import { bookWindowStart } from "@/lib/positions/book-ledger";
import { clampBookPnlWindow, type BookPnlWindow } from "@/lib/positions/value-privacy";
import { chicagoDateString } from "@/lib/scheduling/chicago-schedule";
import { formatQuantity, formatSignedNumber } from "@/lib/utils/format";

type HistoryQuery = { page: number; from?: string; through?: string };

export function ClosedTradeHistory({
  bookId,
  ownBook = true,
  through = chicagoDateString(new Date()),
  revision,
}: {
  bookId: string;
  ownBook?: boolean;
  through?: string;
  revision?: string;
}) {
  const { pnlWindow: storedWindow } = usePositionsPrivacy();
  const pnlWindow = clampBookPnlWindow(storedWindow, ownBook);
  return (
    <ClosedTradeHistoryInner
      key={`${bookId}:${pnlWindow}:${through}`}
      bookId={bookId}
      pnlWindow={pnlWindow}
      through={through}
      revision={revision}
    />
  );
}

function ClosedTradeHistoryInner({
  bookId,
  pnlWindow,
  through,
  revision,
}: {
  bookId: string;
  pnlWindow: BookPnlWindow;
  through: string;
  revision?: string;
}) {
  const hideValues = useHideValues();
  const from = bookWindowStart(pnlWindow, through);
  const [query, setQuery] = useState<HistoryQuery>({
    page: 1,
    from,
    through,
  });
  const [result, setResult] = useState<{
    query: HistoryQuery;
    revision?: string;
    data?: ClosedTradeHistoryPage;
    error?: string;
  }>();
  const response = result?.query === query && result.revision === revision ? result : undefined;
  const customDates = query.from !== from || query.through !== through;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const params = new URLSearchParams({
        book: bookId,
        page: String(query.page),
      });
      if (query.from) params.set("from", query.from);
      if (query.through) params.set("through", query.through);
      try {
        const res = await fetch(`/api/positions/closed-history?${params}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = (await res.json()) as ClosedTradeHistoryPage & {
          error?: unknown;
        };
        if (!res.ok) {
          throw new Error(
            typeof payload.error === "string"
              ? payload.error
              : "Unable to load saved trades.",
          );
        }
        if (!controller.signal.aborted) setResult({ query, revision, data: payload });
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult({
            query,
            revision,
            error:
              error instanceof Error
                ? error.message
                : "Unable to load saved trades.",
          });
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [bookId, query, revision]);

  function applyDates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setQuery({
      page: 1,
      from: String(form.get("from") ?? "") || undefined,
      through: String(form.get("through") ?? "") || undefined,
    });
  }

  const count = response?.data?.total ?? 0;
  const offset = (query.page - 1) * CLOSED_HISTORY_PAGE_SIZE;
  return (
    <section className="space-y-3 px-3 py-2" aria-label="Closed trade history">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={applyDates}
        onReset={() => setQuery({ page: 1, from, through })}
      >
        <label className="text-xs">
          Closed from
          <input
            type="date"
            name="from"
            defaultValue={from}
            className="field-control block"
          />
        </label>
        <label className="text-xs">
          Closed through
          <input
            type="date"
            name="through"
            defaultValue={through}
            className="field-control block"
          />
        </label>
        <Button size="sm" type="submit">
          Apply dates
        </Button>
        {customDates ? (
          <Button size="sm" type="reset" variant="ghost">Reset to book window</Button>
        ) : null}
      </form>
      {!response ? (
        <p role="status" className="text-xs">
          Loading saved trades…
        </p>
      ) : null}
      {response?.error ? (
        <p role="alert" className="text-xs text-[var(--market-negative)]">
          {response.error}
        </p>
      ) : null}
      {response?.data && count === 0 ? (
        <p role="status" className="text-xs text-[var(--ib-text-secondary)]">
          No saved closed trades match these dates.
        </p>
      ) : null}
      {response?.data?.trades.length ? (
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-left text-xs">
            <thead className="border-y border-[var(--ib-border-subtle)] text-[var(--ib-text-secondary)]">
              <tr>
                {[
                  "Ticker",
                  "Side",
                  "Opened",
                  "Closed",
                  "Quantity",
                  "Realized P&L",
                ].map((label) => (
                  <th key={label} scope="col" className="px-1.5 py-2">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ib-border-subtle)]">
              {response.data.trades.map((trade) => (
                <tr key={trade.id} id={`position-row-${trade.id}`} tabIndex={-1}>
                  <td className="px-1.5 py-1.5">
                    <span className="font-medium">
                      {displayPositionTicker(trade.ticker)}
                    </span>
                    <span className="block text-[10px] text-[var(--ib-text-muted)]">
                      {trade.imported ? "Broker sync" : "Manual"}
                    </span>
                  </td>
                  <td className="px-1.5 capitalize">{trade.side}</td>
                  <td className="px-1.5">{trade.entryDate}</td>
                  <td className="px-1.5">{trade.closeDate ?? "—"}</td>
                  <td className="px-1.5 tabular-nums">
                    {hideValues ? "Hidden" : formatQuantity(trade.quantity)}
                  </td>
                  <td className="px-1.5 tabular-nums">
                    {hideValues
                      ? "Hidden"
                      : trade.realizedPnl == null
                        ? "—"
                        : `${formatSignedNumber(trade.realizedPnl)} ${trade.currency}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {query.page > 1 || count > CLOSED_HISTORY_PAGE_SIZE ? (
        <nav
          aria-label="Closed trade history pages"
          className="flex flex-wrap items-center gap-2 text-xs"
        >
          <Button
            size="sm"
            variant="ghost"
            disabled={query.page === 1}
            onClick={() => setQuery({ ...query, page: query.page - 1 })}
          >
            Previous
          </Button>
          <span aria-live="polite">
            {response?.data
              ? `${offset + 1}–${Math.min(offset + CLOSED_HISTORY_PAGE_SIZE, count)} of ${count}`
              : `Page ${query.page}`}
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={offset + CLOSED_HISTORY_PAGE_SIZE >= count}
            onClick={() => setQuery({ ...query, page: query.page + 1 })}
          >
            Next
          </Button>
        </nav>
      ) : null}
    </section>
  );
}
