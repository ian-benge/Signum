"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import type { InstrumentResolutionRow } from "@/lib/watchlists/types";

const DemoAdminWorkspace = dynamic(() => import("./DemoAdminWorkspace"));

type QueueAction =
  { action: "scan" } | { action: "dismiss" | "resolve"; id: string };

async function fetchQueue(signal: AbortSignal) {
  const response = await fetch("/api/admin/instruments", {
    cache: "no-store",
    signal,
  });
  const data: { items?: InstrumentResolutionRow[]; error?: string } =
    await response.json().catch(() => ({}));
  if (!response.ok || !Array.isArray(data.items)) {
    throw new Error(data.error ?? "Queue could not be loaded.");
  }
  return data.items;
}

function InstrumentQueuePanel() {
  const [items, setItems] = useState<InstrumentResolutionRow[] | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void fetchQueue(signal)
      .then((rows) => {
        if (!signal.aborted) setItems(rows);
      })
      .catch((cause) => {
        if (signal.aborted) return;
        setItems(null);
        setError(
          cause instanceof Error ? cause.message : "Queue could not be loaded.",
        );
      })
      .finally(() => {
        if (!signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [revision]);

  async function act(request: QueueAction) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/instruments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(request),
      });
      const data: { error?: string; scanned?: number } = await response
        .json()
        .catch(() => ({}));
      if (!response.ok)
        throw new Error(data.error ?? "The queue could not be updated.");
      setMessage(
        request.action === "scan"
          ? `Scan complete${data.scanned != null ? ` · ${data.scanned} names checked` : ""}.`
          : request.action === "dismiss"
            ? "Item dismissed. Membership was kept."
            : "Marked resolved.",
      );
      setRevision((value) => value + 1);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The queue could not be updated.",
      );
      setBusy(false);
    }
  }

  return (
    <Panel
      title="Unresolved instruments"
      description="Quarantined names stay on coverage lists until you confirm their identity."
      actions={
        <Button
          size="sm"
          onClick={() => void act({ action: "scan" })}
          disabled={busy || !items}
        >
          Run resolver
        </Button>
      }
      bodyClassName="p-0"
    >
      {message ? (
        <p role="status" className="px-3 py-2 text-sm">
          {message}
        </p>
      ) : null}
      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 px-3 py-2 text-sm text-[var(--market-negative)]"
        >
          {error}
          {!items ? (
            <Button
              size="sm"
              onClick={() => {
                setBusy(true);
                setError(null);
                setRevision((value) => value + 1);
              }}
            >
              Retry
            </Button>
          ) : null}
        </div>
      ) : null}
      {busy ? (
        <p
          role="status"
          className="px-3 py-3 text-sm text-[var(--ib-text-secondary)]"
        >
          {items ? "Updating queue…" : "Loading queue…"}
        </p>
      ) : null}
      {items?.length === 0 && !busy ? (
        <p
          role="status"
          className="p-5 text-center text-sm text-[var(--ib-text-secondary)]"
        >
          No open identity issues.
        </p>
      ) : null}
      {items?.length ? (
        <ul
          aria-label="Instrument resolution queue"
          aria-busy={busy}
          className="divide-y divide-[var(--ib-border-subtle)]"
        >
          {items.map((row) => (
            <li
              key={row.id}
              className="grid items-center gap-2 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_auto]"
            >
              <div className="min-w-0 text-[13px] [overflow-wrap:anywhere]">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="font-mono">{row.symbol}</strong>
                  <Badge tone={row.status === "suggested" ? "info" : "warn"}>
                    {row.status}
                  </Badge>
                  {row.suggestedSymbol ? (
                    <span className="text-[var(--ib-text-secondary)]">
                      Suggested:{" "}
                      <span className="font-mono">{row.suggestedSymbol}</span>
                    </span>
                  ) : null}
                </div>
                {row.reason ? (
                  <p className="mt-1 text-[var(--ib-text-secondary)]">
                    {row.reason}
                  </p>
                ) : null}
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  aria-label={`Dismiss ${row.symbol}`}
                  onClick={() => void act({ id: row.id, action: "dismiss" })}
                >
                  Dismiss
                </Button>
                <Button
                  size="sm"
                  disabled={busy}
                  aria-label={`Resolve ${row.symbol}`}
                  onClick={() => void act({ id: row.id, action: "resolve" })}
                >
                  Resolve
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}

export function AdminWorkspace({ demoMode }: { demoMode: boolean }) {
  return demoMode ? (
    <DemoAdminWorkspace>
      <InstrumentQueuePanel />
    </DemoAdminWorkspace>
  ) : (
    <div className="min-w-0 space-y-3">
      <PageHeader
        title="Instrument queue"
        actions={<Badge tone="info">Live queue</Badge>}
      />
      <InstrumentQueuePanel />
    </div>
  );
}
