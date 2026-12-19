import { expect, it } from "vitest";
import { holdingsImpact } from "./holdings-impact";
import type { IntelligenceHeadline } from "./types";

const publishedAt = "2026-12-15T17:00:00Z";
const now = Date.parse("2026-12-15T19:00:00Z");
const representative: IntelligenceHeadline = {
  id: "article",
  title: "Nvidia raises outlook",
  url: "https://example.com/nvidia",
  providerName: "example",
  publishedAt,
  sourceClass: "wire",
  sourceQuality: "secondary",
};
const article = {
  representative,
  eventType: "guidance",
  novelty: "new",
  sentiment: "positive",
  materialityScore: 86,
} as const;

const bars = (after: number) => [
  { barStart: "2026-12-15T16:45:00Z", close: 100 },
  { barStart: "2026-12-15T17:15:00Z", close: after },
];

it("gives the strongest corroborated direct moves 10 and caps peer stories", () => {
  const history = { NVDA: bars(107), SPY: bars(101) };
  expect(holdingsImpact(article, "NVDA", false, history, now))
    .toMatchObject({ score: 10, reaction: { percent: expect.closeTo(7), excess: expect.closeTo(6) } });
  expect(holdingsImpact(article, "NVDA", true, history, now).score).toBe(5);
});

it("discounts market-wide gains, missing benchmarks and conflicting sentiment", () => {
  expect(holdingsImpact(article, "NVDA", false, { NVDA: bars(107), SPY: bars(106) }, now).score).toBe(6);
  expect(holdingsImpact(article, "NVDA", false, { NVDA: bars(107) }, now).score).toBe(8);
  expect(holdingsImpact({ ...article, sentiment: "negative" }, "NVDA", false, { NVDA: bars(107), SPY: bars(101) }, now).score).toBe(6);
  expect(holdingsImpact({ ...article, eventType: "other", sentiment: "neutral" }, "NVDA", false, { NVDA: bars(107), SPY: bars(101) }, now).score).toBe(4);
});

it("does not treat pre-publication, incomplete, or recycled reactions as high impact", () => {
  const history = { NVDA: bars(107), SPY: bars(101) };
  expect(holdingsImpact(article, "NVDA", false, history, Date.parse("2026-12-15T17:28:00Z")))
    .toEqual({ score: 6, reaction: null });
  const lateArticle = { ...article, representative: { ...representative, publishedAt: "2026-12-15T18:00:00Z" } };
  expect(holdingsImpact(lateArticle, "NVDA", false, history, now)).toEqual({ score: 6, reaction: null });
  expect(holdingsImpact({ ...article, novelty: "recycled" }, "NVDA", false, history, now).score).toBe(5);
});
