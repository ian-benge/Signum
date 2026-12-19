import {
  sessionTimingFor,
  scheduledInstant,
} from "@/lib/scheduling/chicago-schedule";
import { researchSession } from "./research-window";
export { researchSession } from "./research-window";
import {
  ARTICLE_LIMIT,
  type Movement,
  type ArticleReview,
  type MoveReview,
  type ResearchArticle,
  type ResearchResult,
} from "./research";
import { deskProvider, ResearchError } from "./research-provider";
import { articleKey, moveKey, type ResearchStore } from "./research-store";

// Only an admin run can fill missing links in a later phase. Reads reuse the
// newest completed review, including an explicit finding of no related news.
function phaseStarts(date: string, now: Date) {
  const close = sessionTimingFor(date, "close_postmarket").sessionCloseAt;
  const starts = [
    scheduledInstant(date, 3, 0),
    scheduledInstant(date, 8, 30),
    scheduledInstant(date, 12, 0),
    close,
  ];
  return [
    ...new Set(
      starts
        .filter((start) => start <= now)
        .map((start) => start.toISOString()),
    ),
  ].reverse();
}

type Work =
  | { action: "research"; articles: ResearchArticle[]; moves: Movement[] }
  | { action: "read"; urls: string[]; tickers: string[] };

export async function runResearch(
  store: ResearchStore,
  work: Work,
  now = new Date(),
): Promise<ResearchResult> {
  const { date, since } = researchSession(now);
  const articles =
    work.action === "research"
      ? work.articles
          .filter(
            (a) =>
              Date.parse(a.publishedAt) <= now.getTime() &&
              Date.parse(a.publishedAt) >= Date.parse(since),
          )
          .slice(0, ARTICLE_LIMIT)
      : [];
  const urls = work.action === "read" ? work.urls : articles.map((a) => a.url);
  const tickers =
    work.action === "read" ? work.tickers : work.moves.map((m) => m.ticker);
  const phases = phaseStarts(date, now);
  const keys = (ticker: string) =>
    phases.map((phase) => moveKey(ticker, phase));
  const cache = await store.read([
    ...urls.map(articleKey),
    ...tickers.flatMap(keys),
  ]);
  const result: ResearchResult = {
    articles: {},
    moves: [],
    reused: 0,
    pending: false,
    usage: { requests: 0, searches: 0, inputTokens: 0, outputTokens: 0 },
  };
  for (const url of urls) {
    const entry = cache.get(articleKey(url));
    if (entry?.kind === "article") result.articles[url] = entry;
  }
  for (const ticker of tickers) {
    const entry = keys(ticker)
      .map((key) => cache.get(key))
      .find(Boolean);
    if (entry?.kind === "move") result.moves.push(entry);
  }
  result.reused = Object.keys(result.articles).length + result.moves.length;
  if (work.action === "read") return result;
  const previous = new Map(result.moves.map((row) => [row.ticker, row]));
  const outstanding = work.moves.filter(({ ticker }) => {
    const saved = previous.get(ticker);
    return ticker === "SPY" || !saved?.direct || !saved.sympathy;
  });

  const provider = deskProvider(async (usage) => {
    result.usage.requests++;
    result.usage.searches += usage.searches;
    result.usage.inputTokens += usage.inputTokens;
    result.usage.outputTokens += usage.outputTokens;
    await store.record(usage).catch(() => {
      result.warning = "Could not save the usage log.";
    });
  });

  // Keep exclusive claims per fact even when several facts share one request.
  // A failure in either source leaves successful work available on retry.
  async function batch<T, R extends ArticleReview | MoveReview>(
    items: T[],
    keyOf: (item: T) => string,
    generate: (input: T[]) => Promise<R[]>,
    accept: (item: T, review: R) => void,
  ) {
    const claims: { item: T; finish: (value: R | null) => Promise<void> }[] =
      [];
    const unique = new Map(items.map((item) => [keyOf(item), item]));
    try {
      for (const [key, item] of unique) {
        if (cache.has(key)) continue;
        const claim = await store.claim(key);
        if (claim) claims.push({ item, finish: claim.finish });
        else result.pending = true;
      }
      if (!claims.length) return;
      const output = await generate(claims.map((c) => c.item));
      const writes = await Promise.allSettled(
        claims.map(async ({ item, finish }, index) => {
          await finish(output[index]);
          accept(item, output[index]);
        }),
      );
      const failed = claims.filter(
        (_, index) => writes[index].status === "rejected",
      );
      if (failed.length) {
        await Promise.allSettled(failed.map((c) => c.finish(null)));
        result.warning = "Some research could not be saved. Try again later.";
      }
    } catch (error) {
      await Promise.allSettled(claims.map((c) => c.finish(null)));
      result.warning =
        error instanceof ResearchError
          ? error.message
          : "Some research could not be saved. Try again later.";
    }
  }
  await Promise.all([
    batch(
      articles,
      (a) => articleKey(a.url),
      provider.review,
      (article, review) => {
        result.articles[article.url] = review;
      },
    ),
    batch(
      outstanding,
      (m) => keys(m.ticker)[0],
      (moves) => provider.search(moves, since, now, previous),
      ({ ticker }, review) => {
        const previous = result.moves.findIndex((m) => m.ticker === ticker);
        if (previous >= 0) {
          result.moves.splice(previous, 1);
          result.reused--;
        }
        result.moves.push(review);
      },
    ),
  ]);
  return result;
}
