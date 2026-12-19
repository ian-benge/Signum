"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { StaleBanner } from "@/components/ui/StaleBanner";
import { StatePanel } from "@/components/ui/StatePanel";
import {
  BrokerageConnect,
  type BrokerageConnectHandle,
} from "@/components/positions/BrokerageConnect";
import type { PositionFormValues } from "@/components/positions/PositionFormDialog";
import { useSnapshotRefresh } from "@/components/positions/useSnapshotRefresh";
import { useBookLedger } from "@/components/positions/useBookLedger";
import { PositionActivity } from "@/components/positions/PositionActivity";
import { ClosedTradeHistory } from "@/components/positions/ClosedTradeHistory";
import { PositionsMetricsStrip } from "@/components/positions/PositionsSummary";
import { PositionsOwnerTabs } from "@/components/positions/PositionsOwnerTabs";
import { PositionsBookTabs } from "@/components/positions/PositionsBookTabs";
import { PositionsTable } from "@/components/positions/PositionsTable";
import { PositionsPrivacyProvider, useHideValues, usePositionsPrivacy } from "@/components/positions/privacy-context";
import { PositionsValuePrivacyToggle } from "@/components/positions/PositionsPrivacy";
import { PositionsTrustStrip } from "@/components/positions/PositionsTrustStrip";
import { TradeEmailsToggle } from "@/components/positions/TradeEmailsToggle";
import { BookRiskPanel } from "@/components/intel/BookRiskPanel";
import {
  applyAccountValueToSnapshot,
  toPositionRecord,
} from "@/lib/positions/assemble";
import { applyCloseToBook, PositionCloseError } from "@/lib/positions/close";
import { mergePolledSnapshot } from "@/lib/positions/coverage";
import { isOwnPositionsBook, omitOwnerPersonalMetrics } from "@/lib/positions/privacy";
import { chicagoDateKey } from "@/lib/market-data/bars-window";
import { closedLotChicagoDate } from "@/lib/positions/closed-window";
import { bookWindowStart } from "@/lib/positions/book-ledger";
import { clampBookPnlWindow } from "@/lib/positions/value-privacy";
import { buildPositionActivity } from "@/lib/positions/math";
import {
  UNASSIGNED_OWNER_ID,
  snapshotBelongsToView,
} from "@/lib/positions/owners";
import type {
  PositionBook,
  PositionRecord,
  PositionsSnapshot,
} from "@/lib/positions/types";
import type { BrokerageSnapshot } from "@/lib/brokerage/types";
import { formatQuantity } from "@/lib/utils/format";
import {
  displayPositionTicker,
  positionUnderlying,
} from "@/lib/positions/option-symbol";
import { cn } from "@/lib/utils/cn";

const PositionFormDialog = dynamic(() =>
  import("./PositionFormDialog").then((mod) => mod.PositionFormDialog),
);

type SideFilter = "all" | "long" | "short";

function matchesPositionFilters(
  row: {
    ticker: string;
    side: string;
    strategy: string | null;
    notes: string | null;
  },
  query: string,
  side: SideFilter,
) {
  if (side !== "all" && row.side !== side) return false;
  const needle = query.trim().toUpperCase();
  if (!needle) return true;
  return (
    row.ticker.includes(needle) ||
    displayPositionTicker(row.ticker).toUpperCase().includes(needle) ||
    (row.strategy ?? "").toUpperCase().includes(needle) ||
    (row.notes ?? "").toUpperCase().includes(needle)
  );
}

function recordsFromSnapshot(snapshot: PositionsSnapshot): PositionRecord[] {
  return snapshot.positions.map(toPositionRecord);
}

function VisibleBookRisk({ tickers }: { tickers: string[] }) {
  const hidden = useHideValues();
  return hidden ? null : <BookRiskPanel openTickers={tickers} />;
}

type PositionsWorkspaceProps = {
  initial: PositionsSnapshot;
  initialTicker?: string | null;
  localLive?: boolean;
};

export function PositionsWorkspace(props: PositionsWorkspaceProps) {
  return (
    <PositionsPrivacyProvider>
      <PositionsWorkspaceInner {...props} />
    </PositionsPrivacyProvider>
  );
}

function PositionsWorkspaceInner({
  initial,
  initialTicker = null,
  localLive = false,
}: PositionsWorkspaceProps) {
  const { pnlWindow: storedWindow } = usePositionsPrivacy();
  const [snapshot, setSnapshot] = useState(initial);
  const [book, setBook] = useState<PositionRecord[]>(() =>
    recordsFromSnapshot(initial),
  );
  const [sessionBooks, setSessionBooks] = useState<
    Record<string, PositionRecord[]>
  >(() => ({
    [initial.bookId || initial.ownerId]: recordsFromSnapshot(initial),
  }));
  const [sessionAccountValues, setSessionAccountValues] = useState<
    Record<string, number | null>
  >(() => ({ [initial.bookId || initial.ownerId]: initial.accountValue }));
  const [sessionOwnerBooks, setSessionOwnerBooks] = useState<
    Record<string, PositionBook[]>
  >(() => ({ [initial.ownerId]: initial.books }));
  const [lastBookByOwner, setLastBookByOwner] = useState<
    Record<string, string>
  >(() => ({ [initial.ownerId]: initial.bookId }));
  const [savingAccountValue, setSavingAccountValue] = useState(false);
  const [savingTradeEmails, setSavingTradeEmails] = useState(false);
  const [bookBusy, setBookBusy] = useState(false);
  const [query, setQuery] = useState(initialTicker ?? "");
  const [side, setSide] = useState<SideFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    if (!initialTicker) return null;
    const ticker = initialTicker.toUpperCase();
    const match = initial.positions.find(
      (row) =>
        row.status === "open" &&
        (positionUnderlying(row.ticker).toUpperCase() === ticker ||
          displayPositionTicker(row.ticker).toUpperCase() === ticker),
    );
    return match?.id ?? null;
  });
  const [formMode, setFormMode] = useState<"add" | "edit" | null>(null);
  const [moveToBookId, setMoveToBookId] = useState("");
  const [showFillTape, setShowFillTape] = useState(false);
  const [viewBusy, setViewBusy] = useState(false);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [pollError, setPollError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [closing, setClosing] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: "error" | "success";
    message: string;
  } | null>(null);

  const viewedOwnerRef = useRef(initial.ownerId);
  const snapshotRef = useRef(snapshot);
  const brokerageRef = useRef<BrokerageConnectHandle | null>(null);
  const [viewerBrokerage, setViewerBrokerage] = useState<
    BrokerageSnapshot | undefined
  >(() =>
    initial.ownerId === initial.viewerId ? initial.brokerage : undefined,
  );
  const demo = snapshot.usingFixtures || snapshot.persistence === "fixtures";
  const activeOwner =
    snapshot.owners.find((owner) => owner.id === snapshot.ownerId) ?? null;
  const bookKey = snapshot.bookId || snapshot.ownerId;

  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  function rememberLots(id: string, nextBook: PositionRecord[]) {
    setBook(nextBook);
    setSessionBooks((current) => ({ ...current, [id]: nextBook }));
  }

  function rememberAccountValue(id: string, value: number | null) {
    setSessionAccountValues((current) => ({ ...current, [id]: value }));
  }

  function rememberOwnerBooks(ownerId: string, books: PositionBook[]) {
    setSessionOwnerBooks((current) => ({ ...current, [ownerId]: books }));
  }

  const accountValueForBook =
    sessionAccountValues[bookKey] !== undefined
      ? sessionAccountValues[bookKey]!
      : snapshot.accountValue;

  const currentViewerBrokerage =
    snapshot.ownerId === snapshot.viewerId && snapshot.brokerage
      ? snapshot.brokerage
      : viewerBrokerage;
  const ownBook = isOwnPositionsBook(snapshot);
  const viewedBrokerage = ownBook
    ? currentViewerBrokerage ?? snapshot.brokerage
    : snapshot.brokerage;

  /** Metrics/weights always reflect the session account value, even if DB save fails. */
  const displaySnapshot = useMemo(() => {
    const next = snapshot.ownerLocked
      ? snapshot
      : applyAccountValueToSnapshot(snapshot, accountValueForBook);
    return omitOwnerPersonalMetrics(next);
  }, [accountValueForBook, snapshot]);
  const selected =
    displaySnapshot.positions.find((row) => row.id === selectedId) ?? null;
  const activeBookRow = snapshot.books.find((row) => row.id === snapshot.bookId);
  const savedBookId = snapshot.persistence === "supabase" && !snapshot.ownerLocked
    ? activeBookRow?.id
    : undefined;
  const savedHistoryRevision = `${historyRevision}:${activeBookRow?.positionCount}:${activeBookRow?.fees}:${snapshot.summary.closedCount}:${snapshot.summary.realizedPnl}`;
  const bookLedger = useBookLedger(
    ownBook ? savedBookId ?? null : null,
    savedHistoryRevision,
  );
  const snaptradeBook = activeBookRow?.source === "snaptrade";
  const canRemoveBrokerageAccount = ownBook && Boolean(
    viewedBrokerage?.connections.some((connection) =>
      connection.accounts.some((account) => account.bookId === snapshot.bookId),
    ),
  );
  const canManageManualLots = snapshot.canEdit && !!activeBookRow && !snaptradeBook;
  const manualBooks = snapshot.books.filter((row) => row.source !== "snaptrade");
  const canMoveSelected = snapshot.canEdit && snaptradeBook && !!selected && selected.source !== "snaptrade";

  function mergeOwnerBooks(
    server: PositionBook[],
    ownerId: string,
  ): PositionBook[] {
    const extras = sessionOwnerBooks[ownerId] ?? [];
    if (!extras.length) return server;
    const ids = new Set(server.map((row) => row.id));
    return [...server, ...extras.filter((row) => !ids.has(row.id))];
  }

  async function refreshFromBook(
    nextBook: PositionRecord[],
    ownerId = snapshot.ownerId,
    accountValue = accountValueForBook,
    bookId = snapshot.bookId,
    books = snapshot.books,
  ) {
    const response = await fetch("/api/positions/snapshot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        positions: nextBook,
        includeClosed: true,
        includeHistory: false,
        ownerId,
        bookId,
        books,
        accountValue,
      }),
    });
    if (!response.ok) throw new Error("Unable to refresh live marks.");
    const next = (await response.json()) as PositionsSnapshot;
    const nextBooks = mergeOwnerBooks(next.books, next.ownerId || ownerId);
    const resolved = {
      ...next,
      books: nextBooks,
      bookId: next.bookId || bookId,
    };
    if (!snapshotBelongsToView(resolved, viewedOwnerRef.current)) return;
    setSnapshot(resolved);
    rememberLots(resolved.bookId || bookId, recordsFromSnapshot(resolved));
    rememberAccountValue(resolved.bookId || bookId, resolved.accountValue);
    rememberOwnerBooks(resolved.ownerId || ownerId, nextBooks);
    setLastBookByOwner((current) => ({
      ...current,
      [resolved.ownerId || ownerId]: resolved.bookId || bookId,
    }));
  }

  const openRows = useMemo(
    () =>
      displaySnapshot.positions.filter(
        (row) =>
          row.status === "open" && matchesPositionFilters(row, query, side),
      ),
    [displaySnapshot.positions, query, side],
  );
  const closedRows = useMemo(
    () =>
      displaySnapshot.positions.filter(
        (row) =>
          row.status === "closed" && matchesPositionFilters(row, query, side),
      ),
    [displaySnapshot.positions, query, side],
  );
  const pnlWindow = clampBookPnlWindow(storedWindow, ownBook);
  const through = bookLedger?.kind === "ready"
    ? bookLedger.ledger.through
    : chicagoDateKey(displaySnapshot.asOf);
  const closedFrom = bookWindowStart(pnlWindow, through);
  const pastClosedRows = useMemo(() => closedRows.filter((row) => {
    const date = closedLotChicagoDate(row);
    return date != null && date <= through && (!closedFrom || date >= closedFrom);
  }), [closedFrom, closedRows, through]);
  const activity = useMemo(
    () => buildPositionActivity([...openRows, ...closedRows]),
    [closedRows, openRows],
  );
  const openRiskTickers = useMemo(() => {
    const symbols = new Set<string>();
    for (const row of displaySnapshot.positions) {
      if (row.status !== "open") continue;
      const ticker = row.ticker.trim().toUpperCase();
      if (ticker) symbols.add(ticker);
      const underlying = positionUnderlying(row.ticker);
      if (underlying) symbols.add(underlying);
    }
    return [...symbols];
  }, [displaySnapshot.positions]);

  function inspectLot(id: string) {
    setQuery("");
    setSide("all");
    setSelectedId(id);
    window.requestAnimationFrame(() => {
      const row = document.getElementById(`position-row-${id}`);
      row?.scrollIntoView({ block: "center" });
      (row?.querySelector("button") ?? row)?.focus({ preventScroll: true });
    });
  }

  async function loadNamedBook(ownerId: string, requestedBookId?: string) {
    viewedOwnerRef.current = ownerId;
    setSelectedId(null);
    setQuery("");
    setSide("all");
    setViewBusy(true);
    setPollError(null);
    const preferred = requestedBookId || lastBookByOwner[ownerId] || undefined;
    try {
      if (demo && preferred && sessionBooks[preferred]) {
        const nextBook = sessionBooks[preferred]!;
        setBook(nextBook);
        const accountValue =
          sessionAccountValues[preferred] !== undefined
            ? sessionAccountValues[preferred]!
            : undefined;
        const books =
          sessionOwnerBooks[ownerId] ??
          (ownerId === snapshot.ownerId ? snapshot.books : undefined);
        await refreshFromBook(
          nextBook,
          ownerId,
          accountValue,
          preferred,
          books,
        );
        return;
      }
      const params = new URLSearchParams({
        includeClosed: "1",
        owner: ownerId,
      });
      if (preferred) params.set("book", preferred);
      const response = await fetch(`/api/positions?${params}`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Unable to load that book.");
      const next = (await response.json()) as PositionsSnapshot;
      const nextBooks = mergeOwnerBooks(next.books, next.ownerId || ownerId);
      const resolvedBookId =
        preferred && nextBooks.some((row) => row.id === preferred)
          ? preferred
          : next.bookId;
      if (demo && resolvedBookId && sessionBooks[resolvedBookId]) {
        await refreshFromBook(
          sessionBooks[resolvedBookId]!,
          next.ownerId || ownerId,
          sessionAccountValues[resolvedBookId],
          resolvedBookId,
          nextBooks,
        );
        return;
      }
      const nextLots = recordsFromSnapshot(next);
      const resolved = { ...next, books: nextBooks, bookId: resolvedBookId };
      if (!snapshotBelongsToView(resolved, viewedOwnerRef.current)) return;
      setSnapshot(resolved);
      rememberOwnerBooks(resolved.ownerId || ownerId, nextBooks);
      setLastBookByOwner((current) => ({
        ...current,
        [resolved.ownerId || ownerId]: resolved.bookId,
      }));
      if (resolved.ownerLocked) {
        return;
      }
      rememberLots(resolved.bookId || next.ownerId, nextLots);
      if (sessionAccountValues[resolved.bookId] === undefined) {
        rememberAccountValue(resolved.bookId, resolved.accountValue);
      }
    } catch (error) {
      viewedOwnerRef.current = snapshotRef.current.ownerId;
      throw error;
    } finally {
      setViewBusy(false);
    }
  }

  async function handleAccountValue(value: number | null) {
    setSavingAccountValue(true);
    setFeedback(null);
    rememberAccountValue(bookKey, value);
    setSnapshot((current) => applyAccountValueToSnapshot(current, value));
    try {
      if (demo) {
        await refreshFromBook(book, snapshot.ownerId, value, snapshot.bookId);
        setFeedback({
          tone: "success",
          message:
            value == null
              ? "Account value cleared for this session."
              : "Account value updated for this session.",
        });
        return;
      }
      const response = await fetch("/api/positions/account", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          accountValue: value,
          ownerId: snapshot.ownerId,
          bookId: snapshot.bookId,
        }),
      });
      const payload = (await response.json()) as {
        snapshot?: PositionsSnapshot;
        accountValue?: number | null;
        error?: string;
      };
      if (!response.ok) {
        setFeedback({
          tone: "error",
          message: `${payload.error ?? "Unable to save account value."} Metrics still use this session’s value.`,
        });
        return;
      }
      if (payload.snapshot) {
        setSnapshot(
          applyAccountValueToSnapshot(
            payload.snapshot,
            payload.snapshot.accountValue ?? value,
          ),
        );
        rememberLots(
          payload.snapshot.bookId || bookKey,
          recordsFromSnapshot(payload.snapshot),
        );
        rememberAccountValue(
          payload.snapshot.bookId || bookKey,
          payload.snapshot.accountValue ?? value,
        );
        rememberOwnerBooks(payload.snapshot.ownerId, payload.snapshot.books);
      }
      setFeedback({
        tone: "success",
        message:
          value == null ? "Account value cleared." : "Account value saved.",
      });
    } catch (error) {
      setFeedback({
        tone: "error",
        message: `${error instanceof Error ? error.message : "Unable to save account value."} Metrics still use this session’s value.`,
      });
    } finally {
      setSavingAccountValue(false);
    }
  }

  async function handleTradeEmails(enabled: boolean) {
    const previous = snapshot.tradeEmails === true;
    setSavingTradeEmails(true);
    setFeedback(null);
    setSnapshot((current) => ({ ...current, tradeEmails: enabled }));
    try {
      const response = await fetch("/api/positions/trade-emails", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          enabled,
          ownerId: snapshot.ownerId,
          bookId: snapshot.bookId,
        }),
      });
      const payload = (await response.json()) as {
        tradeEmails?: boolean;
        snapshot?: PositionsSnapshot;
        error?: string;
      };
      if (!response.ok) {
        throw new Error(
          payload.error ?? "Unable to update trade email notifications.",
        );
      }
      const next = payload.snapshot;
      if (next && snapshotBelongsToView(next, viewedOwnerRef.current)) {
        setSnapshot({
          ...next,
          tradeEmails: payload.tradeEmails ?? next.tradeEmails,
        });
      } else {
        setSnapshot((current) => ({
          ...current,
          tradeEmails: payload.tradeEmails ?? enabled,
        }));
      }
      setFeedback({
        tone: "success",
        message: enabled
          ? "Desk email will send for trades in this account."
          : "Desk email is off for trades in this account.",
      });
    } catch (error) {
      setSnapshot((current) => ({ ...current, tradeEmails: previous }));
      setFeedback({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to update trade email notifications.",
      });
    } finally {
      setSavingTradeEmails(false);
    }
  }

  const pauseRefresh = viewBusy || bookBusy || submitting || closing ||
    savingAccountValue || savingTradeEmails || (!demo && snapshot.persistence !== "supabase");
  useSnapshotRefresh(
    pauseRefresh ? null : `${snapshot.ownerId}:${snapshot.bookId}`,
    async (signal) => {
      const { ownerId, bookId, books } = snapshot;
      if (viewedOwnerRef.current !== ownerId) return;
      const params = new URLSearchParams({ includeClosed: "1", owner: ownerId });
      if (bookId) params.set("book", bookId);
      try {
        const response = demo
          ? await fetch("/api/positions/snapshot", {
              method: "POST",
              headers: { "content-type": "application/json" },
              signal,
              body: JSON.stringify({
                positions: book,
                includeClosed: true,
                includeHistory: false,
                ownerId,
                bookId,
                books,
                accountValue: accountValueForBook,
              }),
            })
          : await fetch(`/api/positions?${params}`, { cache: "no-store", signal });
        if (!response.ok) throw new Error("Refresh failed");
        const next = (await response.json()) as PositionsSnapshot;
        if (
          signal.aborted ||
          snapshotRef.current !== snapshot ||
          !snapshotBelongsToView(next, viewedOwnerRef.current) ||
          (next.bookId && next.bookId !== bookId)
        ) return;
        setPollError(null);
        if (demo) {
          setSnapshot({
            ...next,
            books: mergeOwnerBooks(next.books, ownerId),
            bookId: next.bookId || bookId,
          });
        } else {
          const merged = mergePolledSnapshot(snapshot, next);
          setSnapshot(merged);
          if (!merged.ownerLocked) {
            rememberLots(merged.bookId || merged.ownerId, recordsFromSnapshot(merged));
          }
        }
      } catch {
        if (!signal.aborted) setPollError("Marks did not refresh. Showing the last snapshot.");
      }
    },
  );

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey ||
          event.metaKey || event.altKey || (event.key !== "/" && event.key !== "Escape")) return;
      const target = event.target;
      if (
        document.querySelector('[aria-modal="true"]') ||
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return;
      }
      if (event.key === "/") {
        const filter = document.getElementById("pos-filter");
        if (!filter) return;
        event.preventDefault();
        filter.focus();
      } else if (selectedId) {
        document.getElementById(`position-row-${selectedId}`)?.querySelector("button")?.focus();
        setSelectedId(null);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selectedId]);

  async function handleCreate(values: PositionFormValues) {
    if (!canManageManualLots) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const response = await fetch("/api/positions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ticker: values.ticker,
          assetType: values.assetType,
          side: values.side,
          quantity: values.quantity,
          multiplier: values.multiplier,
          entryPrice: values.entryPrice,
          entryDate: values.entryDate,
          strategy: values.strategy || null,
          notes: values.notes || null,
          ownerId: snapshot.ownerId,
          bookId: snapshot.bookId || undefined,
        }),
      });
      const payload = (await response.json()) as {
        position?: PositionRecord;
        snapshot?: PositionsSnapshot;
        demo?: boolean;
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error ?? "Save failed.");
      if (payload.snapshot) {
        setSnapshot(payload.snapshot);
        rememberLots(
          payload.snapshot.bookId || bookKey,
          recordsFromSnapshot(payload.snapshot),
        );
        rememberOwnerBooks(payload.snapshot.ownerId, payload.snapshot.books);
      } else if (payload.position) {
        const nextBook = [
          ...book,
          {
            ...payload.position,
            bookId: payload.position.bookId ?? snapshot.bookId,
          },
        ];
        rememberLots(bookKey, nextBook);
        await refreshFromBook(nextBook, snapshot.ownerId);
      }
      setFormMode(null);
      setFeedback({
        tone: "success",
        message: payload.demo
          ? "Position added to this session. Demo blotter changes reset on reload."
          : "Position saved to this book.",
      });
    } catch (error) {
      setFeedback({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to add the position.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleEdit(values: PositionFormValues) {
    if (!canManageManualLots || !selected || selected.source === "snaptrade") return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const response = await fetch(`/api/positions/${selected.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ticker: values.ticker,
          assetType: values.assetType,
          side: values.side,
          quantity: values.quantity,
          multiplier: values.multiplier,
          entryPrice: values.entryPrice,
          entryDate: values.entryDate,
          strategy: values.strategy || null,
          notes: values.notes || null,
        }),
      });
      const payload = (await response.json()) as {
        snapshot?: PositionsSnapshot;
        patch?: Partial<PositionRecord>;
        updatedAt?: string;
        demo?: boolean;
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error ?? "Update failed.");
      if (payload.snapshot) {
        setSnapshot(payload.snapshot);
        rememberLots(
          payload.snapshot.bookId || bookKey,
          recordsFromSnapshot(payload.snapshot),
        );
        rememberOwnerBooks(payload.snapshot.ownerId, payload.snapshot.books);
      } else {
        const nextBook = book.map((row) =>
          row.id === selected.id
            ? {
                ...row,
                ticker: values.ticker,
                assetType: values.assetType,
                side: values.side,
                quantity: values.quantity,
                multiplier: values.multiplier,
                entryPrice: values.entryPrice,
                entryDate: values.entryDate,
                strategy: values.strategy || null,
                notes: values.notes || null,
                updatedAt: payload.updatedAt ?? new Date().toISOString(),
              }
            : row,
        );
        rememberLots(bookKey, nextBook);
        await refreshFromBook(nextBook, snapshot.ownerId);
      }
      setFormMode(null);
      setFeedback({
        tone: "success",
        message: payload.demo
          ? "Session position updated."
          : "Position updated.",
      });
    } catch (error) {
      setFeedback({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to update the position.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleClose(input: {
    closePrice: number;
    closeDate: string;
    quantity: number;
  }) {
    if (!canManageManualLots || !selected || selected.source === "snaptrade") return;
    setClosing(true);
    setFeedback(null);
    try {
      const response = await fetch(`/api/positions/${selected.id}/close`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      const payload = (await response.json()) as {
        snapshot?: PositionsSnapshot;
        closePrice?: number;
        closeDate?: string;
        closedAt?: string;
        quantity?: number | null;
        closedLotId?: string;
        demo?: boolean;
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error ?? "Close failed.");
      if (payload.snapshot) {
        setSnapshot(payload.snapshot);
        rememberLots(
          payload.snapshot.bookId || bookKey,
          recordsFromSnapshot(payload.snapshot),
        );
        rememberOwnerBooks(payload.snapshot.ownerId, payload.snapshot.books);
        const remaining = payload.snapshot.positions.find(
          (row) => row.id === selected.id && row.status === "open",
        );
        setSelectedId(remaining ? remaining.id : null);
      } else {
        const result = applyCloseToBook(book, selected.id, {
          closePrice: payload.closePrice ?? input.closePrice,
          closeDate: payload.closeDate ?? input.closeDate,
          quantity: payload.quantity ?? input.quantity,
          closedAt: payload.closedAt ?? new Date().toISOString(),
          closedLotId: payload.closedLotId,
        });
        rememberLots(bookKey, result.book);
        await refreshFromBook(result.book, snapshot.ownerId);
        setSelectedId(result.remaining?.id ?? null);
      }
      const closedQty = payload.quantity ?? input.quantity;
      const partial = closedQty > 0 && closedQty < selected.quantity;
      setFeedback({
        tone: "success",
        message: partial
          ? payload.demo
            ? `Closed ${formatQuantity(closedQty)} of ${formatQuantity(selected.quantity)} in this session. Remaining sleeve stays on the book.`
            : `Closed ${formatQuantity(closedQty)} of ${formatQuantity(selected.quantity)}. Remaining sleeve stays on the book.`
          : payload.demo
            ? "Position closed in this session."
            : "Position closed.",
      });
    } catch (error) {
      setFeedback({
        tone: "error",
        message:
          error instanceof PositionCloseError || error instanceof Error
            ? error.message
            : "Unable to close the position.",
      });
    } finally {
      setClosing(false);
    }
  }

  async function handleMoveManualLot() {
    if (!canMoveSelected || !selected || !manualBooks.some((book) => book.id === moveToBookId)) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const response = await fetch(`/api/positions/${selected.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ moveToBookId }),
      });
      const payload = (await response.json()) as {
        snapshot?: PositionsSnapshot;
        error?: string;
      };
      if (!response.ok || !payload.snapshot) throw new Error(payload.error ?? "Move failed.");
      const next = payload.snapshot;
      rememberLots(bookKey, book.filter((row) => row.id !== selected.id));
      rememberLots(next.bookId, recordsFromSnapshot(next));
      rememberOwnerBooks(next.ownerId, next.books);
      setSnapshot(next);
      setLastBookByOwner((current) => ({ ...current, [next.ownerId]: next.bookId }));
      setMoveToBookId("");
      setFeedback({ tone: "success", message: "Lot moved to the manual book. You can edit or close it there." });
    } catch (error) {
      setFeedback({ tone: "error", message: error instanceof Error ? error.message : "Move failed." });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateBook(title: string) {
    setBookBusy(true);
    setFeedback(null);
    try {
      const response = await fetch("/api/positions/books", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, ownerId: snapshot.ownerId }),
      });
      const payload = (await response.json()) as {
        book?: PositionBook;
        snapshot?: PositionsSnapshot;
        error?: string;
      };
      if (!response.ok)
        throw new Error(payload.error ?? "Unable to create the book.");
      if (payload.snapshot) {
        setSnapshot(payload.snapshot);
        rememberLots(
          payload.snapshot.bookId,
          recordsFromSnapshot(payload.snapshot),
        );
        rememberOwnerBooks(payload.snapshot.ownerId, payload.snapshot.books);
        rememberAccountValue(
          payload.snapshot.bookId,
          payload.snapshot.accountValue,
        );
        setLastBookByOwner((current) => ({
          ...current,
          [payload.snapshot!.ownerId]: payload.snapshot!.bookId,
        }));
        setSelectedId(null);
        return;
      }
      if (!payload.book) throw new Error("Unable to create the book.");
      const books = [...snapshot.books, payload.book];
      rememberOwnerBooks(snapshot.ownerId, books);
      rememberLots(payload.book.id, []);
      rememberAccountValue(payload.book.id, null);
      await refreshFromBook([], snapshot.ownerId, null, payload.book.id, books);
      setSelectedId(null);
      setFeedback({
        tone: "success",
        message: `Created ${payload.book.title}.`,
      });
    } catch (error) {
      setFeedback({
        tone: "error",
        message:
          error instanceof Error ? error.message : "Unable to create the book.",
      });
    } finally {
      setBookBusy(false);
    }
  }

  async function handleRenameBook(id: string, title: string) {
    setBookBusy(true);
    setFeedback(null);
    try {
      const response = await fetch(`/api/positions/books/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title }),
      });
      const payload = (await response.json()) as {
        book?: PositionBook;
        snapshot?: PositionsSnapshot;
        title?: string;
        error?: string;
      };
      if (!response.ok)
        throw new Error(payload.error ?? "Unable to rename the book.");
      if (payload.snapshot) {
        setSnapshot(payload.snapshot);
        rememberOwnerBooks(payload.snapshot.ownerId, payload.snapshot.books);
        return;
      }
      const nextTitle = payload.book?.title ?? payload.title ?? title;
      const books = snapshot.books.map((row) =>
        row.id === id ? { ...row, title: nextTitle } : row,
      );
      rememberOwnerBooks(snapshot.ownerId, books);
      setSnapshot((current) => ({ ...current, books }));
    } catch (error) {
      setFeedback({
        tone: "error",
        message:
          error instanceof Error ? error.message : "Unable to rename the book.",
      });
    } finally {
      setBookBusy(false);
    }
  }

  async function handleDeleteBook(id: string) {
    const removed = snapshot.books.find((book) => book.id === id);
    const removeBrokerage = removed?.source === "snaptrade";
    const failureMessage = removeBrokerage
      ? "Unable to remove the brokerage account."
      : "Unable to delete the book.";
    setBookBusy(true);
    setFeedback(null);
    try {
      const bookPath = `/api/positions/books/${encodeURIComponent(id)}`;
      const response = await fetch(removeBrokerage ? `${bookPath}/brokerage-account` : bookPath, {
        method: "DELETE",
      });
      const payload = (await response.json()) as {
        snapshot?: PositionsSnapshot;
        deletedLots?: number;
        error?: string;
      };
      if (!response.ok)
        throw new Error(payload.error ?? failureMessage);
      setSessionBooks((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
      setSessionAccountValues((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
      const lotCount = payload.deletedLots ?? removed?.positionCount ?? 0;
      const title = removed?.title ?? "book";
      if (payload.snapshot) {
        if (removeBrokerage) setViewerBrokerage(payload.snapshot.brokerage);
        setSnapshot(payload.snapshot);
        rememberLots(
          payload.snapshot.bookId,
          recordsFromSnapshot(payload.snapshot),
        );
        rememberOwnerBooks(payload.snapshot.ownerId, payload.snapshot.books);
        setLastBookByOwner((current) => ({
          ...current,
          [payload.snapshot!.ownerId]: payload.snapshot!.bookId,
        }));
        setSelectedId(null);
      } else {
        const books = snapshot.books.filter((row) => row.id !== id);
        const next = books[0];
        rememberOwnerBooks(snapshot.ownerId, books);
        if (next) {
          await loadNamedBook(snapshot.ownerId, next.id);
        }
        setSelectedId(null);
      }
      setFeedback({
        tone: "success",
        message:
          removeBrokerage
            ? `Removed ${title} from Positions.`
            : lotCount > 0
            ? `Deleted ${title} and ${lotCount} ${lotCount === 1 ? "lot" : "lots"}.`
            : `Deleted ${title}.`,
      });
    } catch (error) {
      setFeedback({
        tone: "error",
        message:
          error instanceof Error ? error.message : failureMessage,
      });
    } finally {
      setBookBusy(false);
    }
  }

  async function handleReorderBooks(bookIds: string[]) {
    const previous = snapshot.books;
    const nextBooks = bookIds
      .map((id) => previous.find((book) => book.id === id))
      .filter((book): book is PositionBook => Boolean(book));
    if (nextBooks.length !== previous.length) return;
    setSnapshot((current) => ({ ...current, books: nextBooks }));
    rememberOwnerBooks(snapshot.ownerId, nextBooks);
    try {
      const response = await fetch("/api/positions/books/reorder", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ownerId: snapshot.ownerId,
          bookIds,
          bookId: snapshot.bookId,
        }),
      });
      const payload = (await response.json()) as {
        snapshot?: PositionsSnapshot;
        error?: string;
      };
      if (!response.ok) {
        throw new Error(payload.error ?? "Unable to reorder books.");
      }
      if (payload.snapshot) {
        const keepBookId =
          snapshot.bookId &&
          payload.snapshot.books.some((book) => book.id === snapshot.bookId)
            ? snapshot.bookId
            : payload.snapshot.bookId;
        const resolved = { ...payload.snapshot, bookId: keepBookId };
        setSnapshot(resolved);
        rememberOwnerBooks(resolved.ownerId, resolved.books);
        rememberLots(resolved.bookId, recordsFromSnapshot(resolved));
      }
    } catch (error) {
      setSnapshot((current) => ({ ...current, books: previous }));
      rememberOwnerBooks(snapshot.ownerId, previous);
      setFeedback({
        tone: "error",
        message:
          error instanceof Error ? error.message : "Unable to reorder books.",
      });
    }
  }

  const openLotCount = displaySnapshot.positions.filter(
    (row) => row.status === "open",
  ).length;
  const closedLotCount = displaySnapshot.positions.filter(
    (row) => row.status === "closed",
  ).length;
  const flatBook =
    !snapshot.ownerLocked && openLotCount === 0 &&
    (closedLotCount > 0 || (activeBookRow?.positionCount ?? 0) > 0);
  const emptyBook = openLotCount === 0 && closedLotCount === 0;
  const sameDayRoundTrips =
    flatBook && (displaySnapshot.summary.closedAverageHoldingDays ?? 0) < 1;
  const primaryRows = flatBook ? pastClosedRows : openRows;
  const secondaryClosed = flatBook ? [] : pastClosedRows;
  const savedCloses = savedBookId ? (
    <ClosedTradeHistory
      bookId={savedBookId}
      ownBook={ownBook}
      through={through}
      revision={savedHistoryRevision}
    />
  ) : null;
  if (snapshot.persistence === "unavailable" && !snapshot.usingFixtures) {
    return (
      <StatePanel
        kind="unavailable"
        title="Position blotter unavailable"
        description={
          snapshot.error ??
          "A live position repository is not connected in this environment."
        }
      />
    );
  }

  return (
      <div className="min-w-0 space-y-3">
        <header className="space-y-2.5">
          <PageHeader
            compact
            title="Positions"
            actions={
              <PositionsTrustStrip
                snapshot={displaySnapshot}
                pollError={pollError}
                viewingName={
                  activeOwner && !activeOwner.isViewer
                    ? activeOwner.displayName
                    : null
                }
              />
            }
          />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--ib-border-subtle)] pb-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <PositionsValuePrivacyToggle />
              {snapshot.ownerId !== UNASSIGNED_OWNER_ID ? (
                <TradeEmailsToggle
                  enabled={snapshot.tradeEmails === true}
                  busy={savingTradeEmails}
                  onToggle={(next) => {
                    void handleTradeEmails(next);
                  }}
                />
              ) : null}
              {savedBookId ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    document
                      .getElementById("closed-trades")
                      ?.scrollIntoView({ block: "start" });
                  }}
                >
                  Closed trades
                </Button>
              ) : null}
            </div>
            <BrokerageConnect
              ref={brokerageRef}
              brokerage={viewedBrokerage}
              canManage={ownBook && snapshot.canEdit}
              canSync={
                ownBook
                  ? Boolean(viewedBrokerage?.connectable)
                  : Boolean(
                      viewedBrokerage?.connections.some(
                        (row) => row.status === "connected",
                      ),
                    )
              }
              headless={false}
              autoSync={!localLive}
              busy={submitting || closing || bookBusy}
              ownerId={snapshot.ownerId}
              bookId={snapshot.bookId}
              onSnapshot={(next) => {
                if (localLive) {
                  if (snapshotBelongsToView(next, viewedOwnerRef.current)) {
                    void loadNamedBook(next.ownerId, snapshotRef.current.bookId).catch(() => {
                      setPollError("Positions could not refresh after the brokerage update.");
                    });
                  }
                  return;
                }
                if (next.ownerId === snapshot.viewerId && next.brokerage) {
                  setViewerBrokerage(next.brokerage);
                }
                rememberOwnerBooks(next.ownerId, next.books);
                if (!next.ownerLocked) {
                  rememberLots(
                    next.bookId || next.ownerId,
                    recordsFromSnapshot(next),
                  );
                  rememberAccountValue(
                    next.bookId || next.ownerId,
                    next.accountValue,
                  );
                }
                setLastBookByOwner((current) => ({
                  ...current,
                  [next.ownerId]: next.bookId,
                }));
                if (!snapshotBelongsToView(next, viewedOwnerRef.current))
                  return;
                const keepBookId =
                  snapshot.bookId &&
                  next.books.some((book) => book.id === snapshot.bookId)
                    ? snapshot.bookId
                    : next.bookId;
                if (keepBookId && keepBookId !== next.bookId) {
                  void loadNamedBook(next.ownerId, keepBookId);
                  return;
                }
                const resolved = mergePolledSnapshot(snapshotRef.current, {
                  ...next,
                  bookId: keepBookId,
                });
                setSnapshot(resolved);
              }}
              onFeedback={setFeedback}
              onHistoryChanged={() =>
                setHistoryRevision((revision) => revision + 1)
              }
            />
            {snapshot.ownerId === snapshot.viewerId && canManageManualLots ? (
              <Button
                variant="primary"
                size="sm"
                className="sm:ml-auto"
                onClick={() => setFormMode("add")}
              >
                <Plus aria-hidden="true" className="size-3.5" />
                Add position
              </Button>
            ) : snaptradeBook ? (
              <Badge tone="brand">Broker-synced</Badge>
            ) : snapshot.ownerId === snapshot.viewerId ? null : (
              <Badge tone="neutral">View only</Badge>
            )}
          </div>
        </header>

        {snapshot.owners.length > 0 ? (
          <div
            className="min-w-0 bg-[var(--ib-canvas)] lg:sticky lg:top-11 lg:z-20 lg:flex lg:items-center lg:gap-3"
          >
            <PositionsOwnerTabs
              owners={snapshot.owners}
              ownerId={snapshot.ownerId}
              busy={viewBusy || bookBusy}
              onSelect={(id) => {
                void loadNamedBook(id).catch((error: unknown) => {
                  setFeedback({
                    tone: "error",
                    message:
                      error instanceof Error
                        ? error.message
                        : "Unable to switch owners.",
                  });
                });
              }}
            />
            {(snapshot.books.length > 0 || snapshot.canEdit) ? (
              <PositionsBookTabs
                key={snapshot.ownerId}
                books={snapshot.books}
                bookId={snapshot.bookId}
                canEdit={snapshot.canEdit}
                canRemoveBrokerageAccount={canRemoveBrokerageAccount}
                busy={bookBusy || viewBusy}
                onSelect={(id) => {
                  void loadNamedBook(snapshot.ownerId, id).catch(
                    (error: unknown) => {
                      setFeedback({
                        tone: "error",
                        message:
                          error instanceof Error
                            ? error.message
                            : "Unable to switch books.",
                      });
                    },
                  );
                }}
                onCreate={(title) => {
                  void handleCreateBook(title);
                }}
                onLinkBrokerage={() => brokerageRef.current?.openPicker()}
                onManageBrokerage={() => brokerageRef.current?.openManage()}
                canLinkBrokerage={Boolean(
                  snapshot.ownerId === snapshot.viewerId &&
                  (currentViewerBrokerage ?? snapshot.brokerage)?.connectable,
                )}
                hasLinkedBrokerage={Boolean(
                  snapshot.ownerId === snapshot.viewerId &&
                  (currentViewerBrokerage ?? snapshot.brokerage)?.connections
                    .length,
                )}
                onRename={(id, title) => {
                  void handleRenameBook(id, title);
                }}
                onDelete={(id) => {
                  void handleDeleteBook(id);
                }}
                onReorder={(bookIds) => {
                  void handleReorderBooks(bookIds);
                }}
              />
            ) : null}
          </div>
        ) : null}

        {feedback ? (
          <div
            role={feedback.tone === "error" ? "alert" : "status"}
            className={
              feedback.tone === "error"
                ? "rounded-[4px] border border-[color-mix(in_oklab,var(--market-negative)_38%,transparent)] bg-[color-mix(in_oklab,var(--market-negative)_8%,transparent)] p-2.5 text-xs text-[var(--market-negative)]"
                : "rounded-[4px] border border-[var(--ib-border-strong)] bg-[var(--ib-surface-2)] p-2.5 text-xs text-[var(--ib-text-secondary)]"
            }
          >
            {feedback.message}
          </div>
        ) : null}

        {snapshot.stale ? <StaleBanner asOf={snapshot.asOf} /> : null}
            {snapshot.error && snapshot.quotesCovered > 0 ? (
              <StatePanel
                kind="info"
                title="Partial marks"
                description={snapshot.error}
                className="py-4"
              />
            ) : null}

            <div
              id={`positions-owner-${snapshot.ownerId}`}
              role="tabpanel"
              aria-labelledby={`tab-owner-${snapshot.ownerId}`}
            >
            <div
              id={`positions-book-${snapshot.bookId}`}
              role={activeBookRow ? "tabpanel" : undefined}
              aria-labelledby={activeBookRow ? `tab-book-${snapshot.bookId}` : undefined}
              className={cn(
                "flex min-w-0 flex-col gap-3",
                (viewBusy || bookBusy) && "pointer-events-none opacity-60",
              )}
              aria-busy={viewBusy || bookBusy}
            >
              {viewBusy || bookBusy ? (
                <span className="sr-only">Loading book</span>
              ) : null}
              <div className="min-w-0">
                  <PositionsMetricsStrip
                    snapshot={displaySnapshot}
                    bookLedger={bookLedger}
                    onAccountValueChange={
                      snapshot.canEdit &&
                      snapshot.books.find((book) => book.id === snapshot.bookId)
                        ?.source !== "snaptrade"
                        ? handleAccountValue
                        : undefined
                    }
                    savingAccountValue={savingAccountValue}
                  />
                </div>

              <div className="min-w-0 space-y-3">
                <Panel
                  id={flatBook ? "closed-trades" : undefined}
                  className={flatBook ? "scroll-mt-20" : undefined}
                  title={flatBook ? "Recent closes" : "Position blotter"}
                  actions={
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {!flatBook &&
                      openRows.length > 0 ? (
                        <Link
                          href="/scanner?book=1"
                          className="text-xs text-[var(--ib-maroon-300)] hover:underline"
                        >
                          Scan positions
                        </Link>
                      ) : null}
                      {flatBook && savedCloses ? null : <Badge tone="neutral">
                        {flatBook
                          ? `${pastClosedRows.length} closed`
                          : `${openRows.length} shown`}
                      </Badge>}
                    </div>
                  }
                  bodyClassName="p-0"
                >
                  {flatBook && savedCloses ? null : (
                  <div className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <div className="min-w-[160px] flex-1">
                      <label htmlFor="pos-filter" className="sr-only">
                        Filter positions
                      </label>
                      <input
                        id="pos-filter"
                        className="field-control scroll-mt-40 sm:h-8 sm:min-h-8 sm:py-1 sm:text-xs"
                        aria-keyshortcuts="/"
                        placeholder="Filter ticker, strategy, notes  (/)"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                      />
                    </div>
                    <div>
                      <label htmlFor="pos-side" className="sr-only">
                        Side
                      </label>
                      <select
                        id="pos-side"
                        className="field-control w-auto sm:h-8 sm:min-h-8 sm:py-1 sm:text-xs"
                        value={side}
                        onChange={(event) =>
                          setSide(event.target.value as SideFilter)
                        }
                      >
                        <option value="all">All sides</option>
                        <option value="long">Long</option>
                        <option value="short">Short</option>
                      </select>
                    </div>
                  </div>
                  )}

                    {canMoveSelected && selected ? (
                      <div className="mx-3 mt-3 flex flex-wrap items-center gap-2 text-xs">
                          <p>
                          {displayPositionTicker(selected.ticker)} was entered manually. Move it to a manual book to edit or close it.
                          </p>
                        {manualBooks.length ? (
                          <>
                            <select
                              id="move-manual-lot"
                              aria-label="Destination manual book"
                              className="field-control"
                              value={moveToBookId}
                              onChange={(event) => setMoveToBookId(event.target.value)}
                            >
                              <option value="">Choose manual book</option>
                              {manualBooks.map((row) => <option key={row.id} value={row.id}>{row.title}</option>)}
                            </select>
                            <Button variant="secondary" size="sm" disabled={!moveToBookId || submitting} onClick={handleMoveManualLot}>
                              Move lot
                            </Button>
                          </>
                        ) : <span>Create a manual book first.</span>}
                      </div>
                    ) : null}

                  {flatBook && savedCloses ? (
                    savedCloses
                  ) : emptyBook && !query.trim() && side === "all" ? (
                    <div className="p-3">
                      <StatePanel
                        kind="empty"
                        title={
                          activeBookRow && activeBookRow.positionCount > 0
                            ? "No recent positions"
                            : snaptradeBook
                            ? "Waiting for holdings"
                            : "No positions on the book"
                        }
                        description={
                          activeBookRow && activeBookRow.positionCount > 0
                            ? "See past positions for closed lots saved for this book."
                            : snaptradeBook
                            ? "This brokerage account has no holdings yet. Sync again after positions appear at the broker."
                            : snapshot.canEdit
                              ? "Add a ticker by hand, or connect a brokerage to import holdings."
                              : `${activeOwner?.displayName ?? "This user"} has no positions on the book.`
                        }
                        actions={
                          canManageManualLots ? (
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => setFormMode("add")}
                            >
                              Add position
                            </Button>
                          ) : undefined
                        }
                      />
                    </div>
                  ) : (
                    <PositionsTable
                      key={flatBook ? "closed-primary" : "full"}
                      rows={primaryRows}
                      selectedId={selectedId}
                      onSelect={setSelectedId}
                      history={snapshot.history}
                      canEdit={canManageManualLots}
                      onEdit={() => setFormMode("edit")}
                      onClosePosition={handleClose}
                      closing={closing}
                      privacy="full"
                      variant={flatBook ? "closed" : "open"}
                      groupFills={flatBook}
                      emptyMessage={
                        flatBook
                          ? "No closed lots match the book window and filters."
                          : "No open lots match the current filters."
                      }
                    />
                  )}
                </Panel>

                {openLotCount > 0 ? (
                  <VisibleBookRisk tickers={openRiskTickers} />
                ) : null}


                {flatBook ? null : (
                  <>
                    <Panel
                      id="closed-trades"
                      className="scroll-mt-20"
                      title="Past positions"
                      actions={savedCloses ? undefined : <Badge tone="neutral">{secondaryClosed.length} closed</Badge>}
                      bodyClassName="p-0"
                    >
                      {savedCloses ?? (
                      <PositionsTable
                        rows={secondaryClosed}
                        selectedId={selectedId}
                        onSelect={setSelectedId}
                        history={snapshot.history}
                        canEdit={canManageManualLots}
                        onEdit={() => setFormMode("edit")}
                        onClosePosition={handleClose}
                        closing={closing}
                        variant="closed"
                        groupFills
                        emptyMessage="No closed lots match the book window and filters."
                      />
                      )}
                    </Panel>

                  </>
                )}
                    {sameDayRoundTrips && !showFillTape ? (
                      <button
                        type="button"
                        className="text-left text-[12px] text-[var(--ib-text-muted)] underline-offset-2 hover:underline"
                        onClick={() => setShowFillTape(true)}
                      >
                        Show fill tape
                      </button>
                    ) : (
                      <Panel
                        title="Entries & exits"
                        description="Newest fills first, including older fills for open names."
                        actions={
                          <Badge tone="neutral">{activity.length} events</Badge>
                        }
                        bodyClassName="p-0"
                      >
                        <PositionActivity
                          key={bookKey}
                          events={activity}
                          selectedId={selectedId}
                          onSelect={(id) => id ? inspectLot(id) : setSelectedId(null)}
                        />
                      </Panel>
                    )}
              </div>
            </div>

            </div>
        {formMode && canManageManualLots ? (
          <PositionFormDialog
            mode={formMode}
            initial={formMode === "edit" ? selected : null}
            submitting={submitting}
            onClose={() => setFormMode(null)}
            onSubmit={formMode === "edit" ? handleEdit : handleCreate}
            submitError={feedback?.tone === "error" ? feedback.message : null}
          />
        ) : null}
      </div>
  );
}
