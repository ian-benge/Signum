import { describe, expect, it, vi } from "vitest";
import { issuerRssFeeds } from "./default-feeds";
import { RssNewsProvider } from "./news";

describe("RssNewsProvider", () => {
  it("ranks headlines across feeds before applying the limit and skips invalid dates", async () => {
    const previous = '<item><title>Older release</title><link>https://example.com/older</link><pubDate>Mon, 14 Dec 2026 14:00:00 GMT</pubDate></item>';
    const invalid = '<item><title>Bad timestamp</title><link>https://example.com/bad</link><pubDate>invalid</pubDate></item>';
    const current = '<item><title>AMD announces quarterly results</title><link>https://ir.amd.com/new</link><pubDate>Tue, 15 Dec 2026 14:00:00 GMT</pubDate></item>';
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(`<rss><channel>${previous}</channel></rss>`))
      .mockResolvedValueOnce(new Response(`<rss><channel>${invalid}${current}</channel></rss>`));
    const provider = new RssNewsProvider({
      feedUrls: ["https://example.com/first.rss", ...issuerRssFeeds(["AMD"])],
      fetchImpl,
    });

    expect(await provider.search({ limit: 1 })).toEqual([
      expect.objectContaining({
        title: "AMD announces quarterly results",
        sourceClass: "primary",
        publisher: "AMD Investor Relations",
        tickers: ["AMD"],
      }),
    ]);
  });
});
