import type { DashboardBookImpact } from "@/lib/dashboard/book-impact";
import { quoteChangePercent } from "@/lib/domain/market-math";
import type { HoldingsHeadline } from "@/lib/intelligence/holdings-news";
import { buildSectorHeatmap } from "@/lib/market-data/overview-analytics";
import type { NormalizedQuote } from "@/lib/providers/types";
import { formatSignedPercent } from "@/lib/utils/format";
import {
  articleUrl,
  type Rating,
  stockMoves,
  type ResearchResult,
} from "./research";

type StockImpact = {
  ticker: string;
  percent: number | null;
  driver: string;
  rating?: Rating;
  reaction?: HoldingsHeadline["impacts"][number]["reaction"];
};

type Article = {
  title: string;
  summary: string;
  url: string;
  publishedAt: string;
  publisher: string;
};

export type HoldingArticle = Article & StockImpact;
export type HoldingGroup = {
  ticker: string;
  percent: number | null;
  articles: HoldingArticle[];
};

function strongestFirst(a: StockImpact, b: StockImpact) {
  return (
    Number(!!b.rating) - Number(!!a.rating) ||
    Math.abs(b.rating?.sentiment ?? 0) - Math.abs(a.rating?.sentiment ?? 0) ||
    Math.abs(b.percent ?? 0) - Math.abs(a.percent ?? 0)
  );
}

export function marketContext(tape: NormalizedQuote[]) {
  const sectors = buildSectorHeatmap(tape)
    .filter((cell) => cell.key !== "SMH" && cell.changePercent != null)
    .sort((a, b) => b.changePercent! - a.changePercent!);
  if (sectors.length >= 2) {
    const leader = sectors[0];
    const laggard = sectors.at(-1)!;
    const advancing = sectors.filter((c) => c.changePercent! > 0).length;
    return `${advancing} of ${sectors.length} tracked sectors are higher. ${leader.label} leads at ${formatSignedPercent(leader.changePercent)}, while ${laggard.label} trails at ${formatSignedPercent(laggard.changePercent)}.`;
  }
  const indexes = [
    ["QQQ", "Nasdaq 100"],
    ["IWM", "Russell 2000"],
  ].flatMap(([symbol, name]) => {
    const change = quoteChangePercent(tape.find((q) => q.ticker === symbol));
    return change == null
      ? []
      : [`${name} (${symbol}) ${formatSignedPercent(change)}`];
  });
  return (
    indexes.join(" · ") || "No confirmed market catalyst for this session."
  );
}

export function sourceName(url: string) {
  return new URL(url).hostname.replace(/^www\./, "");
}

export function holdingStories(
  book: DashboardBookImpact,
  symbols: string[],
  tape: NormalizedQuote[],
  headlines: HoldingsHeadline[],
  research?: ResearchResult,
): HoldingGroup[] {
  const prices = new Map(tape.map((q) => [q.ticker, quoteChangePercent(q)]));
  for (const move of stockMoves(book)) prices.set(move.ticker, move.percent);
  const held = new Set(symbols);
  const checked = new Set(research?.moves.map((move) => move.ticker));
  const candidates: HoldingArticle[] = [];
  for (const { ticker, direct, sympathy } of research?.moves ?? []) {
    if (!held.has(ticker)) continue;
    for (const rating of [direct, sympathy]) {
      if (!rating) continue;
      candidates.push({
        ...rating,
        ticker,
        percent: prices.get(ticker) ?? null,
        publisher: sourceName(rating.url),
        rating,
      });
    }
  }

  // Model-discovered peers can be absent from the feed's static theme membership.
  // Use the model's company-specific assessment as-is, even for a countervailing event.
  for (const { article, impacts } of headlines) {
    const url = articleUrl(article.canonicalUrl || article.url);
    if (!url) continue;
    const review = research?.articles[url];
    if (!review) continue;
    for (const { ticker } of impacts) checked.add(ticker);
    for (const rating of review.ratings) {
      const { ticker, driver } = rating;
      if (!held.has(ticker)) continue;
      checked.add(ticker);
      candidates.push({
        ticker,
        driver,
        rating,
        url,
        percent: prices.get(ticker) ?? null,
        reaction: impacts.find((i) => i.ticker === ticker)?.reaction,
        title: article.title,
        summary: article.summary?.trim() ?? "",
        publisher: article.publisher ?? article.providerName,
        publishedAt: article.publishedAt,
      });
    }
  }

  // Before research runs, keep the existing feed shortlist separate and unscored.
  for (const { article, impacts, sentiment } of headlines) {
    const url = articleUrl(article.canonicalUrl || article.url);
    if (!url || research?.articles[url]) continue;
    for (const { ticker, reason, reaction } of impacts) {
      if (
        !held.has(ticker) ||
        checked.has(ticker) ||
        reason ||
        (!book.usingFixtures && !["positive", "negative"].includes(sentiment))
      )
        continue;
      const percent = prices.get(ticker) ?? null;
      if (percent && percent > 0 !== (sentiment === "positive")) continue;
      checked.add(ticker);
      candidates.push({
        ticker,
        percent,
        driver: ticker,
        reaction,
        url,
        title: article.title,
        summary: article.summary?.trim() ?? "",
        publisher: article.publisher ?? article.providerName,
        publishedAt: article.publishedAt,
      });
    }
  }

  // Sorting before grouping keeps both levels strongest first. The same URL
  // may appear in the feed and web search, or have different scores per stock.
  candidates.sort(
    (a, b) =>
      strongestFirst(a, b) ||
      Date.parse(b.publishedAt) - Date.parse(a.publishedAt),
  );
  const groups = new Map<string, HoldingGroup>();
  for (const article of candidates) {
    const { ticker, percent, url } = article;
    const group = groups.get(ticker);
    if (!group) {
      groups.set(ticker, { ticker, percent, articles: [article] });
    } else if (!group.articles.some((item) => item.url === url)) {
      group.articles.push(article);
    }
  }
  return [...groups.values()];
}

export type CatalystFilter = "All" | "Direct" | "Sympathy";
export function filterStories(groups: HoldingGroup[], filter: CatalystFilter) {
  if (filter === "All") return groups;
  // A filter can hide the strongest article for a holding.
  return groups
    .flatMap((group) => {
      const articles = group.articles.filter(
        (article) =>
          (article.driver === group.ticker) === (filter === "Direct"),
      );
      return articles.length ? [{ ...group, articles }] : [];
    })
    .sort((a, b) => strongestFirst(a.articles[0], b.articles[0]));
}
