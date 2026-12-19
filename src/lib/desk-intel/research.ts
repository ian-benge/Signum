import type { DashboardBookImpact } from "@/lib/dashboard/book-impact";
import type { HoldingsHeadline } from "@/lib/intelligence/holdings-news";
import { positionUnderlying } from "@/lib/positions/option-symbol";

export const HOLDINGS_PER_BATCH = 4;
export const ARTICLE_LIMIT = HOLDINGS_PER_BATCH * 2;
export const SYMBOL_PATTERN = /^[A-Z][A-Z0-9.-]{0,11}$/;

export type ResearchArticle = {
  url: string;
  publishedAt: string;
  subjects: string[];
};
// A signed, company-specific assessment from the model. Never a price return.
export type Rating = {
  sentiment: number;
  confidence: "low" | "medium" | "high";
  reason: string;
  driver: string;
};
export type ArticleReview = {
  kind: "article";
  ratings: (Rating & { ticker: string })[];
};
export type Movement = { ticker: string; percent: number | null };
export type Catalyst = Rating & {
  url: string;
  title: string;
  summary: string;
  publishedAt: string;
};
export type MoveReview = {
  kind: "move";
  ticker: string;
  checkedAt: string;
  direct: Catalyst | null;
  sympathy: Catalyst | null;
};
export type ResearchResult = {
  articles: Record<string, ArticleReview>;
  moves: MoveReview[];
  usage: {
    requests: number;
    searches: number;
    inputTokens: number;
    outputTokens: number;
  };
  reused: number;
  /** Successful writes in this operation, including explicit no-match checks. */
  fresh?: number;
  withoutEvidence?: number;
  issues?: ResearchIssue[];
  /** A project-wide provider rejection, never a restriction on one topic. */
  providerBlocked?: boolean;
  pending: boolean;
  warning?: string;
  note?: string;
};

export type ResearchIssue =
  | "processing_restriction"
  | "insufficient_evidence"
  | "provider_failure"
  | "model_failure"
  | "storage_failure";

// The same syndicated URL can reach the desk through several providers.
export function articleUrl(raw: string) {
  try {
    const url = new URL(raw);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      return null;
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_.*|fbclid|gclid|mc_cid|mc_eid)$/i.test(key))
        url.searchParams.delete(key);
    }
    url.searchParams.sort();
    return url.href.length <= 2048 ? url.href : null;
  } catch {
    return null;
  }
}

export function researchArticles(
  headlines: HoldingsHeadline[],
  holdings: string[],
): ResearchArticle[] {
  const selected = new Map<string, ResearchArticle>();
  // Give every issuer space in the review, even when one name dominates the feed.
  const candidates = holdings.flatMap((ticker) => {
    const direct = headlines.filter((h) => h.subjects.includes(ticker));
    const peers = headlines.filter((h) =>
      h.impacts.some((i) => i.ticker === ticker && i.reason),
    );
    // Reserve one slot for an industry event even on a busy issuer news day.
    // Prefer a peer's earnings/guidance over a second routine company headline.
    const peer =
      peers.find((h) => /earnings|guidance/i.test(h.eventType)) ?? peers[0];
    return [
      ...new Set([direct[0], peer, ...direct, ...peers].filter(Boolean)),
    ].slice(0, 2);
  });
  for (const { article, subjects } of candidates) {
    const url = articleUrl(article.canonicalUrl || article.url);
    if (
      !url ||
      selected.has(url) ||
      !subjects.every((t) => SYMBOL_PATTERN.test(t))
    )
      continue;
    selected.set(url, {
      url,
      publishedAt: new Date(article.publishedAt).toISOString(),
      subjects,
    });
    if (selected.size === ARTICLE_LIMIT) break;
  }
  return [...selected.values()];
}

// dayPercent is signed for the position. An option premium is not an
// underlying stock return, so it must never trigger a stock-move search.
export function stockMoves(book: DashboardBookImpact) {
  const moves = new Map<string, number>();
  if (!book.ownerLocked && !book.usingFixtures && !book.stale) {
    const positions = book.accounts?.length
      ? book.accounts.flatMap(
          (account) => account.openPositions ?? account.contributors,
        )
      : (book.openPositions ?? book.contributors);
    for (const { ticker, dayPercent, side } of positions) {
      if (
        positionUnderlying(ticker) !== ticker ||
        !SYMBOL_PATTERN.test(ticker) ||
        dayPercent == null ||
        !Number.isFinite(dayPercent)
      )
        continue;
      moves.set(ticker, side === "short" ? -dayPercent : dayPercent);
    }
  }
  return [...moves]
    .map(([ticker, percent]) => ({ ticker, percent }))
    .sort(
      (a, b) =>
        Math.abs(b.percent) - Math.abs(a.percent) ||
        a.ticker.localeCompare(b.ticker),
    );
}

export function bookSymbols(book: DashboardBookImpact) {
  if (book.ownerLocked || book.persistence === "unavailable") return [];
  const roots = book.openTickers.map(positionUnderlying);
  return [
    ...new Set(
      roots.filter((ticker) => ticker !== "SPY" && SYMBOL_PATTERN.test(ticker)),
    ),
  ].sort();
}

export function agreesWithMove(
  rating: Rating,
  percent: number | null | undefined,
) {
  return percent == null || Math.sign(percent) === Math.sign(rating.sentiment);
}
