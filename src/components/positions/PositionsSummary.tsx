"use client";

import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { PortfolioPnlChart } from "@/components/positions/PortfolioPnlChart";
import { BookPnlWindowToggle } from "@/components/positions/PositionsPrivacy";
import type { BookLedgerLoad } from "@/components/positions/useBookLedger";
import {
  useHideValues,
  usePositionsPrivacy,
} from "@/components/positions/privacy-context";
import { MoneyValue, SignedValue } from "@/components/positions/display";
import { cn } from "@/lib/utils/cn";
import { formatSignedPercent } from "@/lib/utils/format";
import {
  BOOK_PNL_WINDOW_LABELS,
  bookPnlForWindow,
  clampBookPnlWindow,
  pnlWindowsForBook,
  type BookPnlWindow,
} from "@/lib/positions/value-privacy";
import { isOwnPositionsBook } from "@/lib/positions/privacy";
import { bookLedgerDays, buildBookLedger, realizedLedgerSeries, type BookLedger } from "@/lib/positions/book-ledger";
import { chicagoDateString } from "@/lib/scheduling/chicago-schedule";
import type { PositionsSnapshot } from "@/lib/positions/types";

function Metric({
  label,
  children,
  hint,
  className,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "min-w-0 px-3 py-2 [overflow-wrap:anywhere]",
        className,
      )}
    >
      <p className="text-[11px] font-medium text-[var(--ib-text-secondary)]">
        {label}
      </p>
      <div className="mt-0.5 font-mono text-[16px] font-medium leading-5 tabular-nums text-[var(--ib-text-primary)] sm:text-[18px] sm:leading-6">
        {children}
      </div>
      {hint ? (
        <p className="mt-0.5 text-[11px] leading-4 text-[var(--ib-text-muted)]">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function LockedPnlStat({
  label,
  value,
  percent,
  hint,
}: {
  label: string;
  value: number | null;
  percent: number | null;
  hint: string;
}) {
  return (
    <div className="min-w-0 px-3 py-2.5">
      <p className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-[var(--ib-text-muted)]">
        {label}
      </p>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <SignedValue
          value={value}
          className="text-[16px] leading-5 sm:text-[18px] sm:leading-6"
        />
        <SignedValue
          value={percent}
          kind="percent"
          className="text-[12px] sm:text-[13px]"
        />
      </div>
      <p className="mt-0.5 text-[11px] text-[var(--ib-text-muted)]">{hint}</p>
    </div>
  );
}

export function LockedOwnerPnlStrip({
  snapshot,
}: {
  snapshot: PositionsSnapshot;
}) {
  const summary = snapshot.summary;
  return (
    <div
      role="group"
      aria-label="Open lot P&L"
      className="grid grid-cols-2 divide-x divide-[var(--ib-border-subtle)] border-b border-[var(--ib-border-subtle)] bg-[var(--ib-surface-2)]"
    >
      <LockedPnlStat
        label="Day P&L"
        value={summary.dayPnl}
        percent={summary.dayPercent}
        hint="Open lots vs prior close"
      />
      <LockedPnlStat
        label="Open P&L"
        value={summary.unrealizedPnl}
        percent={summary.bookReturnPercent}
        hint="Unrealized vs entry"
      />
    </div>
  );
}

export function PositionsMetricsStrip({
  snapshot,
  bookLedger,
  onAccountValueChange,
  savingAccountValue = false,
}: {
  snapshot: PositionsSnapshot;
  bookLedger?: BookLedgerLoad | null;
  onAccountValueChange?: (value: number | null) => void;
  savingAccountValue?: boolean;
}) {
  return (
    <PositionsMetricsStripInner
      key={`${snapshot.bookId}:${snapshot.ownerId}:${String(snapshot.accountValue)}`}
      snapshot={snapshot}
      bookLedger={bookLedger}
      onAccountValueChange={onAccountValueChange}
      savingAccountValue={savingAccountValue}
    />
  );
}

function PositionsMetricsStripInner({
  snapshot,
  bookLedger,
  onAccountValueChange,
  savingAccountValue = false,
}: {
  snapshot: PositionsSnapshot;
  bookLedger?: BookLedgerLoad | null;
  onAccountValueChange?: (value: number | null) => void;
  savingAccountValue?: boolean;
}) {
  const hideValues = useHideValues();
  const { pnlWindow: storedWindow } = usePositionsPrivacy();
  const summary = snapshot.summary;
  const ownBook = isOwnPositionsBook(snapshot);
  const pnlWindow = clampBookPnlWindow(storedWindow, ownBook);
  const ledger = bookLedger?.kind === "ready" ? bookLedger.ledger : undefined;
  const waitingForLedger = Boolean(bookLedger && !ledger && pnlWindow !== "1d");
  const windowed = bookPnlForWindow(snapshot, pnlWindow, ledger);
  const qualityLedger = useMemo(() => {
    if (bookLedger) return ledger;
    return buildBookLedger(
      snapshot.positions.filter((lot) => lot.status === "closed"),
      0,
      chicagoDateString(new Date(snapshot.asOf)),
    );
  }, [bookLedger, ledger, snapshot.asOf, snapshot.positions]);
  const pnlPath = ledger ? realizedLedgerSeries(ledger, pnlWindow) : snapshot.series;
  const totalFees = ledger
    ? ledger.days.reduce((total, day) => total + day.fees, ledger.accountFees)
    : bookLedger ? null : summary.fees;
  const closedCount = qualityLedger
    ? bookLedgerDays(qualityLedger, pnlWindow).reduce((total, day) => total + day.closedCount, 0)
    : null;
  const today = bookPnlForWindow(snapshot, "1d");
  const lifetimeWindow = pnlWindow === "max";
  const showSeparateToday = pnlWindow !== "1d";
  const flat = summary.openCount === 0;
  // Today's amount includes closes, but summary.dayPercent is open lots only.
  const showDayPercent = flat || !summary.realizedTodayPnl;
  const hasAccountValue = snapshot.accountValue != null;
  const activeBook = snapshot.books.find((book) => book.id === snapshot.bookId);
  const brokerageBook = activeBook?.source === "snaptrade";
  const accountHint = !hasAccountValue
    ? "Long market value only"
    : snapshot.accountValueKind === "broker_cash"
      ? "Cash balance · broker"
      : snapshot.accountValueKind === "broker" || brokerageBook
        ? "Account value · broker"
        : "Account value · manual";
  const canEditAccount =
    Boolean(snapshot.canEdit && onAccountValueChange) && !brokerageBook;
  const [draft, setDraft] = useState(
    snapshot.accountValue != null ? String(snapshot.accountValue) : "",
  );
  const [editingAccount, setEditingAccount] = useState(false);

  function commitAccountValue() {
    if (!onAccountValueChange || !canEditAccount) return;
    const trimmed = draft.trim();
    if (!trimmed) {
      onAccountValueChange(null);
      return;
    }
    const next = Number(trimmed);
    if (!Number.isFinite(next) || next <= 0) {
      setDraft(snapshot.accountValue != null ? String(snapshot.accountValue) : "");
      return;
    }
    if (snapshot.accountValue != null && Math.abs(next - snapshot.accountValue) < 0.005) {
      setEditingAccount(false);
      return;
    }
    onAccountValueChange(next);
  }

  return (
    <Panel
      title="Book snapshot"
      actions={
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          <Badge className="max-sm:hidden" tone={flat ? "neutral" : "info"}>
            {flat ? "Flat" : `${summary.openCount} open`}
          </Badge>
          {closedCount != null ? (
            <span className="hidden text-xs text-[var(--ib-text-muted)] md:inline">
              {closedCount} closed
            </span>
          ) : null}
          <BookPnlWindowToggle
            windows={pnlWindowsForBook(ownBook)}
            value={pnlWindow}
          />
        </div>
      }
      bodyClassName="p-0"
    >
      <div
        className={cn(
          "grid grid-cols-2 sm:grid-flow-col sm:auto-cols-fr sm:grid-cols-none",
          !showSeparateToday && flat && !ownBook && "grid-cols-1",
        )}
      >
        {showSeparateToday ? (
          <Metric label="Today" hint={flat ? today.hint : "Realized + open day P&L"}>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <SignedValue value={today.afterFees ?? today.beforeFees} compact />
              {!showDayPercent || today.percent == null ? null : (
                <SignedValue
                  value={today.percent}
                  kind="percent"
                  className="text-[12px] sm:text-[13px]"
                />
              )}
            </div>
          </Metric>
        ) : null}
        <Metric
          label={
            lifetimeWindow
              ? "Total P&L (with fees)"
              : `P&L (${BOOK_PNL_WINDOW_LABELS[pnlWindow]})`
          }
          hint={waitingForLedger
            ? bookLedger?.kind === "error" ? "Saved P&L is unavailable. Refresh to retry." : "Loading saved trades…"
            : windowed.hint}
        >
          {waitingForLedger ? <span role="status" aria-label={bookLedger?.kind === "error" ? "Saved P&L unavailable" : "Loading saved P&L"}>—</span> : <div className="flex flex-wrap items-baseline gap-x-2">
            <SignedValue
              value={
                lifetimeWindow
                  ? windowed.afterFees
                  : (windowed.afterFees ?? windowed.beforeFees)
              }
              compact
            />
            {windowed.percent == null || (pnlWindow === "1d" && !showDayPercent) ? null : (
              <SignedValue
                value={windowed.percent}
                kind="percent"
                className="text-[12px] sm:text-[13px]"
              />
            )}
          </div>}
        </Metric>
        {!flat ? (
          <Metric label="Portfolio" hint={accountHint}>
            <MoneyValue value={summary.portfolioValue} />
          </Metric>
        ) : null}
        {ownBook ? (
          <Metric
            label={flat ? "Cash" : "Est. cash"}
            hint={
              summary.cash == null
                ? "Set account value"
                : summary.cash < 0
                  ? "Account below invested longs"
                  : flat
                    ? "Cash ≈ NAV while flat"
                    : "Account − invested"
            }
          >
            <MoneyValue value={summary.cash} compact />
          </Metric>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--ib-border-subtle)] px-3 py-1 text-xs text-[var(--ib-text-secondary)]">
        {!flat ? (
          <>
            <span>Gross <MoneyValue value={summary.grossExposure} compact /></span>
            <span>
              Net <MoneyValue value={summary.netExposure} compact />
              {!hideValues && summary.netExposurePercent != null ? (
                <span className="ml-1 hidden text-[var(--ib-text-muted)] sm:inline">
                  ({formatSignedPercent(summary.netExposurePercent)} of gross)
                </span>
              ) : null}
            </span>
          </>
        ) : null}
        {canEditAccount && !editingAccount && !hideValues ? (
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto px-1"
            onClick={() => setEditingAccount(true)}
          >
            {hasAccountValue ? "Edit NAV" : "Set account value"}
          </Button>
        ) : null}
        {!flat || ownBook ? (
          <details className="min-w-0 open:w-full">
            <summary className="cursor-pointer py-2 hover:text-[var(--ib-text-primary)]">Breakdown</summary>
            <div className="-mx-3 grid grid-cols-2 sm:grid-flow-col sm:auto-cols-fr sm:grid-cols-none">
              {lifetimeWindow ? (
                <Metric label="P&L (before fees)" hint="Before commissions and account fees">
                  <SignedValue value={waitingForLedger ? null : windowed.beforeFees} compact />
                </Metric>
              ) : null}
              {ownBook ? (
                <Metric label="Total fees" hint="All recorded fees, regardless of window">
                  <MoneyValue value={totalFees} compact />
                </Metric>
              ) : null}
              {!flat ? (
                <>
                  <Metric label="Invested" hint="Long market value">
                    <MoneyValue value={summary.investedValue} compact />
                  </Metric>
                  <Metric label="Open day P&L" hint="Open lots vs prior close">
                    <SignedValue value={summary.dayPnl} compact />
                  </Metric>
                </>
              ) : null}
            </div>
          </details>
        ) : null}
      </div>
      {editingAccount && canEditAccount && !hideValues ? (
        <form className="flex flex-wrap items-end gap-3 border-t border-[var(--ib-border-subtle)] px-3 py-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            commitAccountValue();
          }}
        >
          <div className="min-w-[180px] flex-1">
            <label
              htmlFor="account-value"
              className="mb-1 block font-mono text-[10px] uppercase tracking-[0.08em] text-[var(--ib-text-muted)]"
            >
              Account value (incl. cash)
            </label>
            <input
              id="account-value"
              className="field-control font-mono"
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              placeholder="e.g. 250000"
              value={draft}
              disabled={!canEditAccount || savingAccountValue}
              autoFocus
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setDraft(String(snapshot.accountValue ?? ""));
                  setEditingAccount(false);
                }
              }}
            />
          </div>
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              disabled={savingAccountValue}
            >
              {savingAccountValue ? "Saving…" : "Save"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={savingAccountValue}
              onClick={() => {
                setDraft(String(snapshot.accountValue ?? ""));
                setEditingAccount(false);
              }}
            >
              Cancel
            </Button>
          <p className="pb-2 text-[11px] text-[var(--ib-text-muted)]">
            Estimated cash = account value − long market value. Weights use account value when set.
          </p>
        </form>
      ) : null}
      <ClosedBookQuality ledger={qualityLedger} pnlWindow={pnlWindow} ownBook={ownBook} />
      <div className="border-t border-[var(--ib-border-subtle)] px-3 py-2">
        {bookLedger && !ledger ? (
          <p role="status" className="text-xs text-[var(--ib-text-muted)]">
            {bookLedger.kind === "error" ? "Saved P&L chart unavailable." : "Loading saved P&L chart…"}
          </p>
        ) : (
          <PortfolioPnlChart
            key={pnlWindow}
            series={pnlPath}
            positions={snapshot.positions}
            asOf={snapshot.asOf}
            pnlWindow={pnlWindow}
            realizedOnly={Boolean(ledger)}
          />
        )}
      </div>
    </Panel>
  );
}

function ClosedBookQuality({
  ledger,
  pnlWindow,
  ownBook,
}: {
  ledger?: BookLedger;
  pnlWindow: BookPnlWindow;
  ownBook: boolean;
}) {
  const days = ledger ? bookLedgerDays(ledger, pnlWindow) : [];
  const quality = days.reduce((total, day) => ({
    count: total.count + day.closedCount,
    wins: total.wins + day.winCount,
    losses: total.losses + day.lossCount,
    winnerPnl: total.winnerPnl + day.winnerPnl,
    loserPnl: total.loserPnl + day.loserPnl,
  }), { count: 0, wins: 0, losses: 0, winnerPnl: 0, loserPnl: 0 });
  const realizedPnl = (window: BookPnlWindow) =>
    ledger ? bookLedgerDays(ledger, window).reduce(
      (total, day) => total + day.gross - day.fees, 0,
    ) : null;

  return (
    <section aria-label="Closed-book quality" className="border-t border-[var(--ib-border-subtle)]">
      <h3 className="px-3 pt-2 text-xs font-medium text-[var(--ib-text-secondary)]">
        Closed-book quality
      </h3>
      <div className="grid grid-cols-2 min-[420px]:grid-cols-3 sm:grid-cols-5">
        <Metric label="Hit rate">
          {quality.count ? `${Math.round((quality.wins / quality.count) * 100)}%` : "—"}
        </Metric>
        <Metric label="Avg winner">
          <SignedValue value={quality.wins ? quality.winnerPnl / quality.wins : null} compact />
        </Metric>
        <Metric label="Avg loser">
          <SignedValue value={quality.losses ? quality.loserPnl / quality.losses : null} compact />
        </Metric>
        <Metric label="1W P&L">
          <SignedValue value={realizedPnl("1w")} compact />
        </Metric>
        {ownBook ? (
          <Metric label="1M P&L">
            <SignedValue value={realizedPnl("1m")} compact />
          </Metric>
        ) : null}
      </div>
    </section>
  );
}
