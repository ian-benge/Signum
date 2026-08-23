import { describe, expect, it } from "vitest";
import {
  newsDigestRequestFromSearchParams,
  newsDigestRequestIdentity,
  newsDigestRequestToSearchParams,
} from "./news-digest-request";

describe("news digest request", () => {
  it("normalizes the exact filter contract carried over the URL", () => {
    const params = new URLSearchParams();
    params.set("q", "  AI   power contracts  ");
    params.append("ticker", "nvda,META,NVDA,bad$ticker");
    params.append("type", "filing,not_a_type");
    params.append("theme", "Power,POWER");
    params.set("material", "1");
    params.set("window", "This Week");

    expect(newsDigestRequestFromSearchParams(params)).toEqual({
      query: "AI power contracts",
      tickers: ["NVDA", "META"],
      eventTypes: ["filing"],
      themes: ["power"],
      materialOnly: true,
      window: "this week",
    });
  });

  it("serializes filters with the same names used by the news workspace", () => {
    const params = newsDigestRequestToSearchParams({
      query: "semiconductor filing",
      tickers: ["NVDA", "META"],
      eventTypes: ["filing"],
      themes: ["semiconductors"],
      materialOnly: true,
      window: "last hour",
    });

    expect(Object.fromEntries(params)).toEqual({
      q: "semiconductor filing",
      ticker: "NVDA,META",
      type: "filing",
      theme: "semiconductors",
      material: "1",
      window: "last hour",
    });
  });

  it("uses an order-insensitive semantic identity for cache partitioning", () => {
    const first = newsDigestRequestIdentity({
      query: "  POWER  ",
      tickers: ["VST", "CEG"],
      eventTypes: ["contract", "filing"],
      themes: ["power", "grid"],
      materialOnly: true,
      window: "Today",
    });
    const second = newsDigestRequestIdentity({
      query: "power",
      tickers: ["ceg", "vst"],
      eventTypes: ["filing", "contract"],
      themes: ["grid", "power"],
      materialOnly: true,
      window: "today",
    });

    expect(first).toEqual(second);
  });
});
