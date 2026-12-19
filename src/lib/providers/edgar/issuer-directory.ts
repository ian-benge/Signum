import type { Env } from "@/lib/env";
import { normalizeNewsTicker } from "@/lib/intelligence/ticker-input";
import { createEdgarUserAgent } from "./corporate";

export type ListedIssuer = { ticker: string; name: string; cik?: number };

const DIRECTORY_TTL_MS = 24 * 60 * 60 * 1_000;
let cached: { issuers: ListedIssuer[]; expiresAt: number } | undefined;
let pending: Promise<ListedIssuer[]> | undefined;

export async function listEdgarIssuers(env: Env): Promise<ListedIssuer[]> {
  if (cached && cached.expiresAt > Date.now()) return cached.issuers;
  pending ??= fetch("https://www.sec.gov/files/company_tickers.json", {
    headers: { accept: "application/json", "user-agent": createEdgarUserAgent(env) },
    signal: AbortSignal.timeout(5_000),
  }).then(async (response) => {
    if (!response.ok) throw new Error(`SEC issuer directory returned HTTP ${response.status}`);
    const rows: Record<string, { ticker?: unknown; title?: unknown; cik_str?: number }> = await response.json();
    const issuers = Object.values(rows).flatMap((row) => {
      const ticker = typeof row?.ticker === "string" ? normalizeNewsTicker(row.ticker) : null;
      return ticker && typeof row.title === "string" ? [{ ticker, name: row.title.trim(), cik: row.cik_str }] : [];
    });
    cached = { issuers, expiresAt: Date.now() + DIRECTORY_TTL_MS };
    return issuers;
  }).catch((error) => {
    if (cached) return cached.issuers;
    throw error;
  }).finally(() => { pending = undefined; });
  return pending;
}

export function findListedIssuers(issuers: ListedIssuer[], query: string, limit = 8): ListedIssuer[] {
  const ticker = normalizeNewsTicker(query);
  const words = query.trim().toLowerCase();
  if (!words) return [];
  const matches = issuers.flatMap((row) => {
    const name = row.name.toLowerCase();
    if (row.ticker === ticker) return [{ row, rank: 0 }];
    if (name === words || name.startsWith(`${words} `)) return [{ row, rank: 1 }];
    if (ticker && row.ticker.startsWith(ticker)) return [{ row, rank: 2 }];
    if (words.length >= 3 && name.includes(words)) return [{ row, rank: 3 }];
    return [];
  });
  return matches.sort((a, b) => a.rank - b.rank || a.row.ticker.localeCompare(b.row.ticker))
    .slice(0, limit).map(({ row }) => row);
}
