import { toCanonicalSymbol } from "@/lib/market-data/earnings/symbols";

export const TICKER_NEWS_PROVIDER_ID = "yahoo-ticker-rss";

export function normalizeNewsTicker(value: string): string | null {
  const ticker = toCanonicalSymbol(value.trim().replace(/^\$/, ""));
  return ticker && ticker.length <= 16 && /[A-Z]/.test(ticker) &&
    /^[A-Z0-9]+(?:[.-][A-Z0-9]+)*$/.test(ticker) ? ticker : null;
}
