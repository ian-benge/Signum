"use client";

import { useEffect, useEffectEvent, useRef } from "react";

const REFRESH_MS = 15_000;

/** The page already has a snapshot. Only fetch early for a new, unloaded selection. */
export function useSnapshotRefresh(
  scope: string | null,
  refresh: (signal: AbortSignal) => Promise<void>,
  refreshOnChange = false,
) {
  const previousScope = useRef(scope);
  const pull = useEffectEvent(refresh);

  useEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    const immediate = refreshOnChange && previousScope.current !== scope;
    previousScope.current = scope;
    let due = Date.now() + (immediate ? 0 : REFRESH_MS);
    let timer: number;
    let running = false;

    async function tick() {
      window.clearTimeout(timer);
      if (running || document.visibilityState === "hidden") return;
      const remaining = due - Date.now();
      if (remaining > 0) {
        timer = window.setTimeout(tick, remaining);
        return;
      }
      running = true;
      try {
        await pull(controller.signal);
      } finally {
        running = false;
        if (!controller.signal.aborted) {
          due = Date.now() + REFRESH_MS;
          timer = window.setTimeout(tick, REFRESH_MS);
        }
      }
    }

    void tick();
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [scope, refreshOnChange]);
}
