"use client";

import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from "react";
import { History, RefreshCw, Unplug, X } from "lucide-react";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ClientMarketTime } from "@/components/ui/ClientMarketTime";
import { StatusIndicator } from "@/components/ui/StatusIndicator";
import {
  HISTORY_LOOKBACKS,
  HISTORY_LOOKBACK_LABELS,
  type HistoryLookback,
} from "@/lib/brokerage/history-lookback";
import { FEATURED_BROKERS, type BrokerageSnapshot } from "@/lib/brokerage/types";
import type { SyncResult } from "@/lib/brokerage/sync";
import { isUsEquityMonitorWindow } from "@/lib/scheduling/chicago-schedule";
import type { PositionsSnapshot } from "@/lib/positions/types";

type PortalState = "picker" | "portal" | "manage" | "import" | null;
type SyncStatus = {
  kind: "running" | "queued" | "completed" | "failed";
  label: string;
  detail: string;
};

function holdingsImporting(brokerage?: BrokerageSnapshot) {
  return brokerage?.connections.some((row) =>
    /holdings are still importing/i.test(row.lastSyncError ?? ""),
  ) ?? false;
}

function syncingStatus(holdingsOnly: boolean): SyncStatus {
  return {
    kind: "running",
    label: "Syncing brokerage",
    detail: holdingsOnly
      ? "Refreshing current holdings and balances."
      : "Refreshing holdings and balances, and checking the past week of fills.",
  };
}

function brokerageErrorText(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) return error;
  if (error && typeof error === "object" && "message" in error &&
      typeof error.message === "string" && error.message.trim()) return error.message;
  return fallback;
}

const BROKERAGE_REFRESH_MS = 15_000;

export type BrokerageConnectHandle = {
  openPicker: () => void;
  openManage: () => void;
};

export function BrokerageConnect({
  brokerage,
  canManage,
  busy,
  bookId,
  ownerId,
  canSync,
  autoSync = true,
  headless = false,
  onSnapshot,
  onHistoryChanged,
  onFeedback,
  ref,
}: {
  brokerage: BrokerageSnapshot | undefined;
  canManage: boolean;
  busy: boolean;
  bookId?: string;
  ownerId?: string;
  canSync?: boolean;
  autoSync?: boolean;
  headless?: boolean;
  onSnapshot: (snapshot: PositionsSnapshot) => void;
  onHistoryChanged?: () => void;
  onFeedback: (message: { tone: "error" | "success"; message: string }) => void;
  ref?: Ref<BrokerageConnectHandle | null>;
}) {
  const titleId = useId();
  const allHistoryNoticeId = useId();
  const [panel, setPanel] = useState<PortalState>(null);
  const [redirectUri, setRedirectUri] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [disconnectTarget, setDisconnectTarget] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lookbackBusy, setLookbackBusy] = useState<HistoryLookback | null>(null);
  const [lastBrokerageStatus, setLastBrokerageStatus] = useState<{
    ownerId?: string;
    operation: "sync" | "history";
    status: SyncStatus;
  } | null>(null);
  const portalFrameRef = useRef<HTMLIFrameElement>(null);
  const snapshot = brokerage ?? {
    configured: false,
    connectable: false,
    connections: [],
  };
  const connected = snapshot.connections.length > 0;
  const needsReconnect = snapshot.connections.some(
    (row) => row.status !== "connected",
  );
  const liveSyncCooldown = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSnapshotRef = useRef(onSnapshot);
  const onFeedbackRef = useRef(onFeedback);
  const mountedRef = useRef(true);
  const syncingRef = useRef(false);
  const pendingAnnounceRef = useRef(false);
  const activeHoldingsOnly = useRef<boolean | null>(null);
  const pullHoldingsRef = useRef<
    (announce: boolean, silent?: boolean, holdingsOnly?: boolean) => Promise<void>
  >(async () => undefined);
  const importing = holdingsImporting(brokerage);
  const syncEnabled = canSync ?? snapshot.connectable;
  const syncStatus = lastBrokerageStatus?.ownerId === ownerId
    ? lastBrokerageStatus?.status
    : undefined;
  const syncRunning = syncStatus?.kind === "running";
  const visibleStatus: SyncStatus | undefined = syncStatus ?? (importing ? {
    kind: "queued",
    label: "Waiting for holdings",
    detail: "The broker is still preparing current holdings.",
  } : undefined);

  function reportStatus(status: SyncStatus, operation: "sync" | "history" = "sync") {
    if (mountedRef.current) setLastBrokerageStatus({ ownerId, operation, status });
  }

  useImperativeHandle(ref, () => ({
    openPicker() {
      if (!canManage) return;
      setActionError(null);
      setPanel("picker");
    },
    openManage() {
      if (!canManage) return;
      setActionError(null);
      setDisconnectTarget(null);
      setPanel(connected ? "manage" : "picker");
    },
  }), [canManage, connected]);

  function withBook(path: string) {
    const [base, query = ""] = path.split("?");
    const params = new URLSearchParams(query);
    if (bookId) params.set("book", bookId);
    if (ownerId) params.set("owner", ownerId);
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  }

  async function pullHoldings(
    announce: boolean,
    silent = false,
    holdingsOnly = false,
  ) {
    if (syncingRef.current) {
      if (announce && activeHoldingsOnly.current !== null) {
        pendingAnnounceRef.current = true;
        reportStatus(syncingStatus(activeHoldingsOnly.current));
      }
      return;
    }
    if (holdingsOnly && liveSyncCooldown.current !== null) return;
    syncingRef.current = true;
    activeHoldingsOnly.current = holdingsOnly;
    pendingAnnounceRef.current = announce ||
      (!holdingsOnly && syncStatus?.kind === "queued" && lastBrokerageStatus?.operation === "sync") ||
      (importing && !syncStatus);
    if (pendingAnnounceRef.current) reportStatus(syncingStatus(holdingsOnly));
    if (!silent) setWorking(true);
    try {
      const response = await fetch(
        withBook(
          holdingsOnly ? "/api/brokerage/sync?live=1" : "/api/brokerage/sync",
        ),
        {
          method: "POST",
        },
      );
      const payload = (await response.json()) as Partial<SyncResult> & {
        brokerage?: BrokerageSnapshot;
        snapshot?: PositionsSnapshot;
        error?: unknown;
      };
      const shouldAnnounce = pendingAnnounceRef.current;
      pendingAnnounceRef.current = false;
      if (!response.ok) {
        if (shouldAnnounce || !silent) {
          reportStatus({
            kind: "failed",
            label: "Sync failed",
            detail: brokerageErrorText(payload?.error, "Unable to sync brokerage holdings."),
          });
        }
        return;
      }
      if (payload.snapshot && mountedRef.current) {
        if (liveSyncCooldown.current !== null) clearTimeout(liveSyncCooldown.current);
        liveSyncCooldown.current = setTimeout(() => {
          liveSyncCooldown.current = null;
        }, 12_000);
        onSnapshotRef.current(payload.snapshot);
      }
      if (shouldAnnounce || (payload.historyImported ?? 0) > 0) {
        const warning = payload.warnings?.find(Boolean);
        const connections = payload.brokerage ?? payload.snapshot?.brokerage;
        const hasConnection = connections?.connections.some(
          (connection) => connection.status === "connected",
        );
        if (payload.pending) {
          // Hosted releases may still return only the combined pending flag.
          const waitingOnHoldings = payload.holdingsPending ?? (holdingsOnly || holdingsImporting(connections));
          const waitingOnHistory = payload.historyPending === true;
          const label = waitingOnHoldings && waitingOnHistory
            ? "Waiting for holdings and recent fills"
            : waitingOnHoldings
              ? "Waiting for holdings"
              : waitingOnHistory
                ? "Waiting for recent fills"
                : "Waiting for brokerage data";
          reportStatus({
            kind: "queued",
            label,
            detail: "The broker hasn’t made this data available yet. Sync again to check.",
          });
        } else if (!hasConnection || warning) {
          reportStatus({
            kind: "failed",
            label: "Brokerage needs attention",
            detail: warning ?? "No active connection yet. Finish authorization and sync again.",
          });
        } else {
          const imported = payload.historyImported ?? 0;
          const updated = payload.historyUpdated ?? 0;
          const historyDetail = imported || updated
            ? ` Recent closed lots: ${imported} added, ${updated} updated.`
            : " No changes from recent fills.";
          reportStatus({
            kind: "completed",
            label: "Sync complete",
            detail: "Holdings and balances refreshed." + (holdingsOnly ? "" : historyDetail),
          });
        }
      }
    } catch (error) {
      const shouldAnnounce = pendingAnnounceRef.current;
      pendingAnnounceRef.current = false;
      if (shouldAnnounce || !silent) {
        reportStatus({
          kind: "failed",
          label: "Sync failed",
          detail:
            error instanceof Error
              ? error.message
              : "Unable to sync brokerage holdings.",
        });
      }
    } finally {
      syncingRef.current = false;
      activeHoldingsOnly.current = null;
      if (!silent) setWorking(false);
    }
  }

  async function importHistory(lookback: HistoryLookback) {
    if (syncingRef.current) return;
    syncingRef.current = true;
    setWorking(true);
    setLookbackBusy(lookback);
    setActionError(null);
    try {
      const response = await fetch(withBook("/api/brokerage/history"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lookback }),
      });
      const payload = (await response.json().catch((error: unknown) => {
        if (response.ok) throw error;
        return {};
      })) as {
        snapshot?: PositionsSnapshot;
        pending?: boolean;
        incomplete?: boolean;
        imported?: number;
        skipped?: number;
        fills?: number;
        updated?: number;
        lookback?: HistoryLookback;
        fromDate?: string | null;
        toDate?: string | null;
        firstTransactionDate?: string | null;
        error?: unknown;
        warnings?: string[];
      };
      if (!response.ok) {
        const error = payload?.error;
        const timedOut = response.status === 504 ||
          (error != null && typeof error === "object" && "code" in error &&
            error.code === "FUNCTION_INVOCATION_TIMEOUT");
        setActionError(timedOut
          ? "The server timed out before confirming the import. Some lots may already be saved. You can retry without adding the same lots twice."
          : brokerageErrorText(error, "Unable to import past trades."));
        return;
      }
      if (payload.snapshot && mountedRef.current) {
        onSnapshotRef.current(payload.snapshot);
      }
      if (mountedRef.current) onHistoryChanged?.();
      const warning = payload.warnings?.find((text) => typeof text === "string" && text.trim());
      const imported = payload.imported ?? 0;
      const updated = payload.updated ?? 0;
      const windowLabel =
        HISTORY_LOOKBACK_LABELS[payload.lookback ?? lookback].toLowerCase();
      const range =
        payload.fromDate && payload.toDate
          ? ` (${payload.fromDate} → ${payload.toDate})`
          : payload.firstTransactionDate
            ? ` (SnapTrade history starts ${payload.firstTransactionDate})`
            : "";
      const detail = payload.pending
        ? warning ?? "Trade history is still importing from the brokerage — try again later."
        : payload.incomplete
          ? warning ?? "Not all trades could be imported."
          : imported > 0
            ? `Imported ${imported} closed lot${imported === 1 ? "" : "s"} from ${windowLabel}${range}.`
            : updated > 0
              ? `Updated fees and P&L on ${updated} closed lot${updated === 1 ? "" : "s"} from ${windowLabel}${range}.`
              : warning ?? `No new closed lots in ${windowLabel}.`;
      const coverage = lookback === "all" && payload.fills && payload.fromDate && payload.toDate
        ? ` Received ${payload.fills} broker fills across linked accounts from ${payload.fromDate} through ${payload.toDate}. Choose Max in Book snapshot to view all saved lots.`
        : "";
      reportStatus({
        kind: payload.incomplete ? "failed" : payload.pending ? "queued" : "completed",
        label: payload.incomplete ? "History import incomplete" : payload.pending ? "Waiting for trade history" : "History import complete",
        detail: detail + coverage,
      }, "history");
      setPanel(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Unable to import past trades.");
    } finally {
      syncingRef.current = false;
      setWorking(false);
      setLookbackBusy(null);
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (liveSyncCooldown.current !== null) clearTimeout(liveSyncCooldown.current);
      liveSyncCooldown.current = null;
    };
  }, []);

  useEffect(() => {
    onSnapshotRef.current = onSnapshot;
    onFeedbackRef.current = onFeedback;
    pullHoldingsRef.current = pullHoldings;
  });

  useEffect(() => {
    if (panel !== "portal") return;
    const snaptradeOrigins = new Set([
      "https://app.snaptrade.com",
      "https://connect.snaptrade.com",
      "https://app.staging.snaptrade.com",
    ]);
    function onMessage(event: MessageEvent) {
      if (!snaptradeOrigins.has(event.origin) || event.source !== portalFrameRef.current?.contentWindow) return;
      const data = event.data;
      if (!data) return;
      if (data.status === "SUCCESS") {
        setPanel(null);
        setRedirectUri(null);
        void pullHoldingsRef.current(true);
      } else if (data.status === "ERROR") {
        setPanel(null);
        setRedirectUri(null);
        onFeedbackRef.current({
          tone: "error",
          message: "Brokerage connection did not complete. You can try again.",
        });
      }
      if (data === "CLOSE_MODAL" || data === "ABANDONED" || data === "CLOSED") {
        setPanel(null);
        setRedirectUri(null);
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [panel]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const status = params.get("status");
    const flag = params.get("brokerage");
    if (status === "SUCCESS" || flag === "return" || flag === "connected") {
      const url = new URL(window.location.href);
      url.searchParams.delete("status");
      url.searchParams.delete("brokerage");
      url.searchParams.delete("connection_id");
      window.history.replaceState({}, "", url.pathname + url.search);
      if (status === "ERROR") {
        onFeedbackRef.current({
          tone: "error",
          message: "Brokerage connection did not complete. You can try again.",
        });
        return;
      }
      void pullHoldingsRef.current(true);
    }
  }, []);

  const importRetryRef = useRef(false);

  useEffect(() => {
    if (panel || !snapshot.connectable || !connected || needsReconnect) return;
    if (!importing) {
      importRetryRef.current = false;
      return;
    }
    if (importRetryRef.current) return;
    importRetryRef.current = true;
    const timer = window.setTimeout(() => {
      void pullHoldingsRef.current(false, true);
    }, 12_000);
    return () => window.clearTimeout(timer);
  }, [connected, importing, needsReconnect, panel, snapshot.connectable]);

  useEffect(() => {
    if (!autoSync || panel || !snapshot.connectable || !connected || needsReconnect) return;

    let ticks = 0;
    let lastTick = -Infinity;
    function tick() {
      if (document.visibilityState === "hidden") return;
      const now = performance.now();
      if (now - lastTick < 1_000) return;
      lastTick = now;
      ticks += 1;
      const session = isUsEquityMonitorWindow();
      if (!session && ticks % 4 !== 0) return;
      const holdingsOnly = session && ticks % 4 !== 0;
      void pullHoldingsRef.current(false, true, holdingsOnly);
    }

    tick();
    const interval = window.setInterval(tick, BROKERAGE_REFRESH_MS);
    function onVisible() {
      if (document.visibilityState === "visible") tick();
    }
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [autoSync, connected, needsReconnect, panel, snapshot.connectable]);

  async function startConnect(broker: string | null, reconnectId?: string) {
    setWorking(true);
    setActionError(null);
    try {
      const response = await fetch("/api/brokerage/connect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ broker, reconnectId }),
      });
      const payload = (await response.json()) as {
        redirectUri?: string;
        error?: unknown;
      };
      if (!response.ok || !payload.redirectUri) {
        setActionError(brokerageErrorText(payload?.error, "Unable to open the brokerage portal."));
        return;
      }
      setLastBrokerageStatus(null);
      setRedirectUri(payload.redirectUri);
      setPanel("portal");
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Unable to open the brokerage portal.");
    } finally {
      setWorking(false);
    }
  }

  function finishPortal(result: "connected" | "error") {
    setPanel(null);
    setRedirectUri(null);
    if (result === "error") {
      onFeedback({
        tone: "error",
        message: "Brokerage connection did not complete. You can try again.",
      });
      return;
    }
    void pullHoldings(true);
  }

  async function disconnect(id: string) {
    setWorking(true);
    setActionError(null);
    try {
      const response = await fetch(withBook(`/api/brokerage/connections/${id}`), {
        method: "DELETE",
      });
      const payload = (await response.json()) as {
        snapshot?: PositionsSnapshot;
        error?: unknown;
      };
      if (!response.ok) {
        setActionError(brokerageErrorText(payload?.error, "Unable to disconnect that brokerage."));
        return;
      }
      if (payload.snapshot && mountedRef.current) {
        onSnapshot(payload.snapshot);
      }
      setLastBrokerageStatus(null);
      onFeedback({
        tone: "success",
        message: "Brokerage disconnected in Signum. Manual lots are unchanged. Use Link brokerage to connect again.",
      });
      setDisconnectTarget(null);
      setPanel(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Unable to disconnect that brokerage.");
    } finally {
      setWorking(false);
    }
  }

  if (headless) return null;
  if (!canManage && !connected) return null;

  return (
    <>
      <div className="flex min-w-0 flex-col gap-1">
        {connected ? (
          <div className="flex flex-wrap items-center gap-1">
            {canManage ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy || working}
                onClick={() => {
                  setActionError(null);
                  setDisconnectTarget(null);
                  setPanel("manage");
                }}
              >
                Manage brokerage
              </Button>
            ) : null}
            {needsReconnect ? (
              <Badge tone="warn">Reconnect brokerage</Badge>
            ) : null}
            {syncEnabled ? (
              <>
                <Button
                  type="button"
                  variant={syncRunning ? "secondary" : "ghost"}
                  size="sm"
                  disabled={busy || working || syncRunning}
                  aria-busy={syncRunning}
                  className={syncRunning ? "disabled:opacity-100" : undefined}
                  title="Refresh holdings and balances and check the past week of fills"
                  onClick={() => void pullHoldings(true)}
                >
                  <RefreshCw aria-hidden="true" className={syncRunning ? "size-3.5 motion-safe:animate-spin" : "size-3.5"} />
                  {syncRunning ? "Syncing…" : "Sync"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy || working}
                  onClick={() => {
                    setActionError(null);
                    setPanel("import");
                  }}
                >
                  <History aria-hidden="true" className="size-3.5" />
                  Import past trades
                </Button>
              </>
            ) : null}
          </div>
        ) : canManage && snapshot.connectable ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy || working || syncRunning}
            onClick={() => {
              setActionError(null);
              setPanel("picker");
            }}
          >
            Link brokerage
          </Button>
        ) : null}
        <div
          role="status"
          aria-label="Brokerage activity"
          aria-atomic="true"
          className={visibleStatus
            ? "flex max-w-lg flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--ib-text-secondary)]"
            : "sr-only"}
        >
          {visibleStatus ? (
            <>
              {syncRunning && connected && syncEnabled ? (
                <span className="sr-only">{visibleStatus.label}</span>
              ) : (
                <StatusIndicator kind={visibleStatus.kind} label={visibleStatus.label} className="motion-reduce:[&>svg]:animate-none" />
              )}
              <span>{visibleStatus.detail}</span>
            </>
          ) : null}
        </div>
      </div>

      {panel ? (
        <WorkspaceDialog
          labelledBy={titleId}
          wide
          onDismiss={() => {
            if (working) return;
            setPanel(null);
            setRedirectUri(null);
            setDisconnectTarget(null);
          }}
        >
            <div className="flex items-center justify-between border-b border-[var(--ib-border-subtle)] px-4 py-3">
              <h2 id={titleId} className="text-sm font-semibold">
                {panel === "manage"
                  ? "Brokerage accounts"
                  : panel === "import"
                    ? "Import past trades"
                    : panel === "portal"
                      ? "Connect brokerage"
                      : "Connect a brokerage"}
              </h2>
              <button
                type="button"
                disabled={working}
                onClick={() => {
                  setPanel(null);
                  setRedirectUri(null);
                  setDisconnectTarget(null);
                }}
                className="grid size-9 place-items-center rounded-[4px] text-[var(--ib-text-muted)] hover:bg-[var(--ib-surface-hover)]"
                aria-label="Close brokerage dialog"
              >
                <X aria-hidden="true" className="size-4" />
              </button>
            </div>
            {actionError ? (
              <p role="alert" className="px-4 pt-3 text-xs text-[var(--market-negative)]">
                {actionError}
              </p>
            ) : null}

            {panel === "picker" ? (
              <div className="space-y-3 p-4">
                <p className="text-[13px] text-[var(--ib-text-secondary)]">
                  Read-only SnapTrade login. This workspace never stores brokerage
                  passwords and cannot place trades.
                </p>
                <div className="grid gap-2">
                  {FEATURED_BROKERS.map((broker) => (
                    <Button
                      key={broker.slug}
                      type="button"
                      variant="secondary"
                      disabled={working}
                      onClick={() => void startConnect(broker.slug)}
                    >
                      {broker.name}
                    </Button>
                  ))}
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={working}
                    onClick={() => void startConnect(null)}
                  >
                    Other SnapTrade brokers
                  </Button>
                </div>
              </div>
            ) : null}

            {panel === "portal" && redirectUri ? (
              <div className="p-0">
                <iframe
                  ref={portalFrameRef}
                  title="SnapTrade connection portal"
                  src={redirectUri}
                  className="h-[70vh] w-full border-0 bg-[var(--ib-surface-inset)]"
                  referrerPolicy="no-referrer"
                  allow="clipboard-read; clipboard-write"
                />
                <div className="flex items-center justify-between gap-2 border-t border-[var(--ib-border-subtle)] px-4 py-2">
                  <a
                    href={redirectUri}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-[11px] text-[var(--ib-maroon-300)] hover:underline"
                  >
                    Open in a new tab
                  </a>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void finishPortal("connected")}
                  >
                    Sync after connecting
                  </Button>
                </div>
              </div>
            ) : null}

            {panel === "manage" ? (
              <div className="space-y-3 p-4">
                {snapshot.connections.map((connection) => (
                  <div
                    key={connection.id}
                    className="rounded-[4px] border border-[var(--ib-border-subtle)] px-3 py-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-[13px] font-medium">
                          {connection.brokerageName}
                        </p>
                        <p className="font-mono text-[11px] text-[var(--ib-text-muted)]">
                          {connection.status === "connected"
                            ? "Connected · read only"
                            : "Reconnect required"}
                          {connection.accounts.length
                            ? ` · ${connection.accounts.map((account) => [account.name, account.numberMasked].filter(Boolean).join(" ")).join(", ")}`
                            : ""}
                        </p>
                        {connection.lastSyncAt ? (
                          <p className="mt-1 text-xs tabular-nums text-[var(--ib-text-muted)]">
                            Last brokerage sync{" "}
                            <ClientMarketTime value={connection.lastSyncAt} />
                          </p>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1">
                        {connection.status === "connected" ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={working}
                            onClick={() => {
                              setActionError(null);
                              setPanel("import");
                            }}
                          >
                            Import past trades
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={working}
                            onClick={() => void startConnect(null, connection.id)}
                          >
                            Reconnect
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={working || disconnectTarget === connection.id}
                          onClick={() => {
                            setActionError(null);
                            setDisconnectTarget(connection.id);
                          }}
                        >
                          <Unplug aria-hidden="true" className="size-3.5" />
                          Disconnect
                        </Button>
                      </div>
                    </div>
                    {disconnectTarget === connection.id ? (
                      <div className="mt-2 space-y-2 border-t border-[var(--ib-border-subtle)] pt-2">
                        <p className="text-xs text-[var(--ib-text-secondary)]">
                          Disconnect {connection.brokerageName}? This stops syncing {connection.accounts.length > 1 ? "all accounts listed above" : "this connection"}. It does not place or cancel any trades at the broker.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button type="button" variant="danger" size="sm" disabled={working} onClick={() => void disconnect(connection.id)}>
                            {working ? "Disconnecting…" : "Confirm disconnect"}
                          </Button>
                          <Button type="button" variant="ghost" size="sm" disabled={working} onClick={() => setDisconnectTarget(null)}>
                            Keep connection
                          </Button>
                        </div>
                      </div>
                    ) : null}
                    {connection.lastSyncError ? (
                      <p className="mt-1 text-[12px] text-[var(--market-negative)]">
                        {connection.lastSyncError}
                      </p>
                    ) : null}
                  </div>
                ))}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={working}
                  onClick={() => setPanel("picker")}
                >
                  Connect another
                </Button>
              </div>
            ) : null}

            {panel === "import" ? (
              <div className="space-y-3 p-4">
                <p className="text-[13px] text-[var(--ib-text-secondary)]">
                  Choose a window for importing closed trades. It needs to
                  include both the entry and exit fills. Use All history for
                  older entries.
                </p>
                <p className="text-[13px] text-[var(--ib-text-secondary)]">
                  SnapTrade order history can lag about a day after you connect.
                  Safe to run again; already imported lots are updated in place.
                </p>
                <p id={allHistoryNoticeId} className="border-l-2 border-[var(--state-info)] pl-2.5 text-xs text-[var(--ib-text-secondary)]">
                  <strong>All history can take several minutes.</strong> Keep this tab open until you see the result.
                </p>
                {lookbackBusy ? (
                  <div role="status" className="flex flex-wrap items-center gap-2 text-xs text-[var(--ib-text-secondary)]">
                    <StatusIndicator kind="running" label={`Importing past trades · ${HISTORY_LOOKBACK_LABELS[lookbackBusy]}`} className="motion-reduce:[&>svg]:animate-none" />
                    <span>Checking fills and updating closed lots.</span>
                  </div>
                ) : null}
                <div
                  role="group"
                  aria-label="Import lookback"
                  className="grid grid-cols-2 gap-2"
                >
                  {HISTORY_LOOKBACKS.map((option) => (
                    <Button
                      key={option}
                      type="button"
                      variant={option === "all" ? "secondary" : "ghost"}
                      size="sm"
                      disabled={busy || working}
                      aria-busy={lookbackBusy === option}
                      aria-describedby={option === "all" ? allHistoryNoticeId : undefined}
                      onClick={() => void importHistory(option)}
                    >
                      <History aria-hidden="true" className="size-3.5" />
                      {lookbackBusy === option
                        ? "Importing…"
                        : HISTORY_LOOKBACK_LABELS[option]}
                    </Button>
                  ))}
                </div>
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={working}
                    onClick={() => setPanel(null)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : null}
        </WorkspaceDialog>
      ) : null}
    </>
  );
}
