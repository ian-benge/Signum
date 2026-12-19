"use client";

import { useEffect, useState } from "react";
import type { BookLedger } from "@/lib/positions/book-ledger";

export type BookLedgerLoad =
  | { kind: "loading" }
  | { kind: "ready"; ledger: BookLedger }
  | { kind: "error" };

export function useBookLedger(
  bookId: string | null,
  revision: string,
): BookLedgerLoad | null {
  const [result, setResult] = useState<{
    bookId: string;
    revision: string;
    load: BookLedgerLoad;
  }>();
  useEffect(() => {
    if (!bookId) return;
    const id = bookId;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(
          `/api/positions/book-ledger?book=${encodeURIComponent(id)}`,
          {
            cache: "no-store",
            signal: controller.signal,
          },
        );
        if (!response.ok) throw new Error("Book ledger unavailable.");
        const ledger: BookLedger = await response.json();
        if (!controller.signal.aborted)
          setResult({ bookId: id, revision, load: { kind: "ready", ledger } });
      } catch {
        if (!controller.signal.aborted)
          setResult({ bookId: id, revision, load: { kind: "error" } });
      }
    }
    void load();
    return () => controller.abort();
  }, [bookId, revision]);
  if (!bookId) return null;
  return result?.bookId === bookId && result.revision === revision
    ? result.load
    : { kind: "loading" };
}
