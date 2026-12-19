import { normalizeNewsTicker, TICKER_NEWS_PROVIDER_ID } from "@/lib/intelligence/ticker-input";
import { toYahooSymbol } from "@/lib/market-data/earnings/symbols";

const TICKER_FEED_URL = "https://feeds.finance.yahoo.com/rss/2.0/headline";

type FeedMetadata = {
  publisher: string;
  tickers: string[];
  sourceClass: "primary" | "wire" | "secondary";
  providerName?: string;
};

const PUBLIC_NEWS_FEEDS = [
  {
    url: "https://www.federalreserve.gov/feeds/speeches_and_testimony.xml",
    publisher: "Federal Reserve",
    sourceClass: "primary",
  },
  {
    url: "https://www.globenewswire.com/RssFeed/subjectcode/13-Earnings%20Releases%20and%20Operating%20Results/feedTitle/GlobeNewswire%20-%20Earnings%20Releases%20and%20Operating%20Results",
    publisher: "GlobeNewswire",
    sourceClass: "wire",
  },
  {
    url: "https://www.globenewswire.com/RssFeed/subjectcode/27-Mergers%20and%20Acquisitions/feedTitle/GlobeNewswire%20-%20Mergers%20and%20Acquisitions",
    publisher: "GlobeNewswire",
    sourceClass: "wire",
  },
] as const;

const ISSUER_NEWS_FEEDS = [
  { ticker: "NVDA", publisher: "NVIDIA Newsroom", url: "https://nvidianews.nvidia.com/cats/press_release.xml" },
  { ticker: "AMD", publisher: "AMD Investor Relations", url: "https://ir.amd.com/news-events/press-releases/rss" },
  { ticker: "AAPL", publisher: "Apple Newsroom", url: "https://www.apple.com/newsroom/rss-feed.rss" },
] as const;

export function issuerRssFeeds(tickers: readonly string[]): string[] {
  return ISSUER_NEWS_FEEDS.filter(({ ticker }) => tickers.includes(ticker)).map(({ url }) => url);
}

export function rssNewsMetadata(url: string): FeedMetadata | null {
  if (url.startsWith(`${TICKER_FEED_URL}?`)) {
    const ticker = normalizeNewsTicker(new URL(url).searchParams.get("s") ?? "");
    if (ticker) return { publisher: "Yahoo Finance", tickers: [ticker], sourceClass: "secondary", providerName: TICKER_NEWS_PROVIDER_ID };
  }
  const issuer = ISSUER_NEWS_FEEDS.find((feed) => feed.url === url);
  if (issuer) {
    return { publisher: issuer.publisher, tickers: [issuer.ticker], sourceClass: "primary" as const };
  }
  const feed = PUBLIC_NEWS_FEEDS.find((entry) => entry.url === url);
  return feed ? { publisher: feed.publisher, tickers: [], sourceClass: feed.sourceClass } : null;
}

/**
 * Official / public market-relevant feeds used when NEWS_RSS_FEEDS is unset.
 * Still SSRF-checked before fetch. Override via NEWS_RSS_FEEDS to replace.
 */
export const DEFAULT_NEWS_RSS_FEEDS = [
  "https://www.federalreserve.gov/feeds/press_all.xml",
  "https://www.bls.gov/feed/bls_latest.rss",
  "https://www.sec.gov/news/pressreleases.rss",
  "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114",
  "https://www.eia.gov/rss/todayinenergy.xml",
  "https://home.treasury.gov/rss/press-releases.xml",
  ...PUBLIC_NEWS_FEEDS.map(({ url }) => url),
  ...ISSUER_NEWS_FEEDS.map(({ url }) => url),
] as const;

export function resolveNewsRssFeeds(csv: string | undefined): string[] {
  const configured = (csv ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (configured.length) return [...new Set(configured)];
  return [...DEFAULT_NEWS_RSS_FEEDS];
}
export function tickerNewsRssFeeds(tickers: readonly string[]): string[] {
  return [...new Set(tickers.flatMap((ticker) => {
    const canonical = normalizeNewsTicker(ticker);
    if (!canonical) return [];
    const url = new URL(TICKER_FEED_URL);
    url.search = new URLSearchParams({ s: toYahooSymbol(canonical), region: "US", lang: "en-US" }).toString();
    return [url.toString()];
  }))];
}
