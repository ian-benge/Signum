import { getEnv } from "@/lib/env";
import { afterEach, expect, it, vi } from "vitest";
import { assembleEvents } from "./assemble";
import { isCatalogTicker } from "./entity-resolve";
import { ingestCompanyNews, resetCompanyNewsCache } from "./ingest";
import { searchEvents } from "./search";

afterEach(() => {
  resetCompanyNewsCache();
  vi.unstubAllGlobals();
});

it("searches public news for a ticker outside the catalog without a paid key", async () => {
  const ticker = "LECO";
  expect(isCatalogTicker(ticker)).toBe(false);
  const timestamp = new Date(Date.now() - 60_000).toUTCString();
  const fetchFeed = vi.fn(async () => new Response(
    `<rss><channel><item><title>Lincoln Electric reports quarterly earnings</title><link>https://finance.yahoo.com/news/lincoln-electric</link><pubDate>${timestamp}</pubDate></item></channel></rss>`,
  ));
  vi.stubGlobal("fetch", fetchFeed);

  const env = getEnv({ NODE_ENV: "test" });
  const result = await ingestCompanyNews(env, [ticker], { marketSearch: true });
  expect(fetchFeed).toHaveBeenCalledExactlyOnceWith(
    "https://feeds.finance.yahoo.com/rss/2.0/headline?s=LECO&region=US&lang=en-US", expect.any(Object),
  );
  expect(result.sources).toContainEqual(expect.objectContaining({ id: "ticker-rss", status: "ok" }));
  const { results } = searchEvents(assembleEvents({ items: result.items }), "", { tickers: [ticker] });
  expect(results).toHaveLength(1);
  expect(results[0]?.title).toBe("Lincoln Electric reports quarterly earnings");
  expect(results[0]?.tickers[0]).toMatchObject({ ticker, confidence: "medium" });
});

it("uses direct issuer news without a paid key and fetches only requested issuers", async () => {
  const timestamp = new Date(Date.now() - 60_000).toUTCString();
  const fetchFeed = vi.fn(async () => new Response(
    `<rss><channel><item><title>New release</title><link>https://www.apple.com/newsroom/release</link><pubDate>${timestamp}</pubDate></item></channel></rss>`,
  ));
  vi.stubGlobal("fetch", fetchFeed);

  const result = await ingestCompanyNews(getEnv({ NODE_ENV: "test" }), ["aapl", "UNMAPPED"]);
  expect(fetchFeed).toHaveBeenCalledExactlyOnceWith("https://www.apple.com/newsroom/rss-feed.rss", expect.any(Object));
  expect(result.items).toEqual([expect.objectContaining({ tickers: ["AAPL"], publisher: "Apple Newsroom" })]);
  expect(result.sources).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: "issuer-rss", status: "ok", itemCount: 1 }),
    expect.objectContaining({ id: "finnhub-company", status: "unavailable" }),
  ]));
});
