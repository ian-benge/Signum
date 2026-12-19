import { THEMES } from "@/lib/intelligence/themes";
import {
  isQuarantineSymbol,
  listCatalogInstruments,
} from "@/lib/watchlists/instrument-catalog";
import { SYMBOL_PATTERN } from "./research";

// These groups come only from Signum's source-controlled research universe.
// Every member of a group produces the same public investigation. Never pass
// portfolio composition, order, prior review state, prices or article text.
const issuers = [
  ...new Set([
    ...listCatalogInstruments().map((row) => row.ticker),
    ...THEMES.flatMap((theme) => theme.relatedTickers),
    "IBM",
    "XOM",
    "SPY",
  ]),
].filter(
  (ticker) => SYMBOL_PATTERN.test(ticker) && !isQuarantineSymbol(ticker),
);
const groupSize = 4;
const cohorts = new Map<string, readonly string[]>();
for (let start = 0; start < issuers.length;) {
  // Merge any short tail into the last group. Groups never overlap.
  const end =
    issuers.length - start < 2 * groupSize ? issuers.length : start + groupSize;
  const group = issuers.slice(start, end);
  for (const ticker of group) cohorts.set(ticker, group);
  start = end;
}

export function publicResearchUniverse(tickers: readonly string[]) {
  return [
    ...new Set(tickers.flatMap((ticker) => cohorts.get(ticker) ?? [])),
  ].sort();
}

export function isResearchIssuer(ticker: string) {
  return cohorts.has(ticker);
}
