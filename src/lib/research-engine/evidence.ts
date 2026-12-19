import type { Article, Run, Snapshot } from "./state";

// The fixture uses fixed-width UTC strings. Unknown first availability fails closed.
export function isEligible(
  run: Run,
  item: Article | { symbol: string; observedAt: string; availableAt?: string | null },
) {
  if (!item.availableAt || item.symbol !== run.symbol) return false;
  const eventAt = "publishedAt" in item ? item.publishedAt : item.observedAt;
  return eventAt <= item.availableAt && item.availableAt <= run.cutoff;
}

// Evidence can be knowable at the cutoff but too late to explain the measured move.
export function inPriceWindow({ previousClose, latest }: Snapshot, article: Article) {
  return (
    previousClose !== null &&
    latest !== null &&
    previousClose.observedAt < article.publishedAt &&
    article.publishedAt <= latest.observedAt
  );
}
