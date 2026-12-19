import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as policy from "../ai/evidence-policy";
import { emptyBookImpact } from "@/lib/dashboard/book-impact";
import { filterStories, holdingStories } from "./briefing";
import {
  articleUrl,
  researchArticles,
  stockMoves,
  type ArticleReview,
} from "./research";
import { articleKey, localResearchStore } from "./research-store";
import { researchSession, runResearch } from "./research-service";

const now = new Date("2026-12-18T18:30:00.000Z");
const article = {
  url: "https://news.test/report",
  title: "Quarterly results",
  summary: "Revenue doubled",
  publisher: "Publisher",
  publishedAt: "2026-12-18T13:00:00Z",
  subjects: ["NVDA"],
};
const rating = {
  sentiment: 9,
  driver: "NVDA",
  confidence: "high",
  reason: "Revenue doubled.",
} as const;
const review: ArticleReview = {
  kind: "article",
  ratings: [
    { ...rating, ticker: "NVDA" },
    {
      ...rating,
      ticker: "AMD",
      sentiment: -8,
      reason: "Pricing pressure on a competing product.",
    },
  ],
};
const batch = {
  articles: [
    {
      url: article.url,
      publishedAt: article.publishedAt,
      ratings: review.ratings,
    },
  ],
};
const moves = [
  { ticker: "NVDA", percent: 3 },
  { ticker: "MSFT", percent: -3 },
];
const task = { action: "research" as const, articles: [article], moves };
const source = "https://news.test/report2";
const web = {
  ...rating,
  driver: "MSFT",
  sentiment: -9,
  reason: "Guidance was cut.",
  publishedAt: "2026-12-18T13:10:00-05:00",
  title: "Microsoft cuts guidance",
  summary: "Sales forecasts fell.",
  url: source,
};
const empty = { ticker: "NVDA", direct: null, sympathy: null };
function result(value: object, url?: string) {
  return Response.json({
    status: "completed",
    usage: { input_tokens: 55, output_tokens: 25 },
    output: [
      ...(url
        ? [
            {
              type: "web_search_call",
              status: "completed",
              action: { sources: [{ url }] },
            },
          ]
        : []),
      {
        type: "message",
        content: [{ type: "output_text", text: JSON.stringify(value) }],
      },
    ],
  });
}

describe("shared desk research", () => {
  let root: string;
  const request = vi.fn();
  const cache = (firm = "desk") => localResearchStore(firm, root);
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "desk-research-"));
    vi.stubEnv("OPENAI_DESK_INTEL_API_KEY", "desk-test");
    vi.stubEnv("OPENAI_HEATMAP_API_KEY", "heatmap-test");
    vi.stubGlobal("fetch", request);
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    vi.restoreAllMocks();
    request.mockReset();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("independently reviews matching web articles and company groups, then reuses both results", async () => {
    request.mockImplementation(async (_url, init) =>
      JSON.parse(init.body).text.format.name === "desk_move_search"
        ? result(
            {
              findings: [
                empty,
                { ticker: "MSFT", direct: web, sympathy: null },
              ],
            },
            source + "?utm_source=openai",
          )
        : result(batch, article.url),
    );
    const first = await runResearch(cache(), task, now);
    expect(first.moves.find((m) => m.ticker === "MSFT")?.direct?.url).toBe(
      source,
    );
    expect(first.usage).toEqual({
      requests: 2,
      searches: 2,
      inputTokens: 110,
      outputTokens: 50,
    });
    const bodies = request.mock.calls.map(([, init]) => JSON.parse(init.body));
    expect(bodies.every((b) => b.store === false)).toBe(true);
    expect(request.mock.calls[0][1].headers.Authorization).toBe(
      "Bearer desk-test",
    );
    const input = JSON.parse(
      bodies.find((b) => b.text.format.name === "desk_move_search").input,
    );
    expect(input.symbols.map((s: { ticker: string }) => s.ticker)).toEqual([
      "AAPL",
      "GOOGL",
      "MSFT",
      "NVDA",
    ]);
    expect(
      input.industries.find(
        (t: { name: string }) => t.name === "Semiconductors",
      ).companies,
    ).toContain("MU");
    expect(bodies.every((b) => b.tools[0].type === "web_search")).toBe(true);
    expect(bodies.reduce((n, b) => n + b.max_tool_calls, 0)).toBe(8);
    expect(JSON.stringify(bodies)).not.toMatch(
      /changePercent|news\.test|Quarterly results|Revenue doubled|Publisher/,
    );
    expect(first).toMatchObject({ fresh: 3, withoutEvidence: 1, reused: 0 });
    expect(first.articles[article.url]).toEqual(review);
    const edited = { ...article, summary: "Edited excerpt" };
    const next = await runResearch(
      cache(),
      { ...task, articles: [edited] },
      now,
    );
    expect(next).toMatchObject({ reused: 3, usage: { requests: 0 } });
    const read = {
      action: "read" as const,
      urls: [article.url],
      tickers: ["MSFT"],
    };
    expect(
      (await runResearch(cache(), read, now)).articles[article.url],
    ).toEqual(review);
    expect((await runResearch(cache("other"), read, now)).reused).toBe(0);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("rejects uncited, stale, future and malformed results and caches an empty check", async () => {
    const findings = [
      {
        ticker: "MSFT",
        direct: { ...web, url: "https://unknown.test/" },
        sympathy: null,
      },
      {
        ticker: "NVDA",
        direct: { ...web, driver: "NVDA", publishedAt: "2026-12-17T13:00:00Z" },
        sympathy: null,
      },
      {
        ticker: "AMD",
        direct: null,
        sympathy: { ...web, publishedAt: "2026-12-18T19:15:00Z" },
      },
      {
        ticker: "IBM",
        direct: { ...web, driver: "IBM", sentiment: 11 },
        sympathy: { ...web, driver: "IBM" },
      },
    ];
    request.mockResolvedValueOnce(result({ findings }, source));
    const work = {
      ...task,
      articles: [],
      moves: findings.map((f) => ({ ticker: f.ticker, percent: -1 })),
    };
    const response = await runResearch(cache(), work, now);
    expect(response.moves).toHaveLength(4);
    expect(
      response.moves.every((m) => m.direct === null && m.sympathy === null),
    ).toBe(true);
    expect(
      (await runResearch(cache(), work, new Date("2026-12-18T19:00:00Z")))
        .reused,
    ).toBe(4);
    expect(request).toHaveBeenCalledTimes(1);
    expect(
      (
        await runResearch(
          cache(),
          { action: "read", urls: [], tickers: ["MSFT"] },
          new Date("2026-12-21T16:00:00Z"),
        )
      ).moves,
    ).toEqual([]);
  });

  it("requires precise timing for a source on the cutoff day", async () => {
    const findings = [
      {
        ticker: "MSFT",
        direct: { ...web, publishedAt: "2026-12-18" },
        sympathy: null,
      },
    ];
    request.mockResolvedValueOnce(result({ findings }, source));
    const checked = await runResearch(
      cache(),
      { ...task, articles: [], moves: [moves[1]] },
      now,
    );
    expect(checked.moves[0].direct).toBeNull();
    expect(checked.withoutEvidence).toBe(1);
  });

  it("only a new admin run fills missing channels after midday and retains earlier evidence", async () => {
    const spy = {
      ticker: "SPY",
      direct: { ...web, driver: "SPY", publishedAt: "2026-12-18T14:05:00Z" },
      sympathy: null,
    };
    const peer = {
      ticker: "AMD",
      direct: null,
      sympathy: {
        ...web,
        driver: "NVDA",
        sentiment: -8,
        publishedAt: "2026-12-18T14:05:00Z",
      },
    };
    const work = {
      ...task,
      articles: [],
      moves: [
        { ticker: "SPY", percent: -0.1 },
        { ticker: "AMD", percent: -1 },
      ],
    };
    const morning = new Date("2026-12-18T16:00:00Z");
    request
      .mockResolvedValueOnce(result({ findings: [spy, peer] }, source))
      .mockResolvedValueOnce(
        result(
          {
            findings: [
              spy,
              {
                ticker: "AMD",
                direct: { ...web, driver: "AMD", url: article.url },
                sympathy: null,
              },
            ],
          },
          article.url,
        ),
      );
    const first = await runResearch(cache(), work, morning);
    expect(
      first.moves.find((m) => m.ticker === "AMD")?.sympathy?.sentiment,
    ).toBe(-8);
    expect((await runResearch(cache(), work, morning)).usage.requests).toBe(0);
    const saved = await runResearch(
      cache(),
      { action: "read", urls: [], tickers: ["SPY"] },
      now,
    );
    expect(saved.moves[0].checkedAt).toBe(morning.toISOString());
    const update = await runResearch(cache(), work, now);
    expect(update.usage.requests).toBe(1);
    expect(request.mock.calls[1][1].body).not.toMatch(
      /Sales forecasts fell|Microsoft cuts guidance|news\.test|changePercent/,
    );
    expect(update.moves.find((m) => m.ticker === "SPY")?.checkedAt).toBe(
      now.toISOString(),
    );
    expect(
      JSON.parse(JSON.parse(request.mock.calls[1][1].body).input).symbols,
    ).toContainEqual({
      ticker: "AMD",
      searchDirect: true,
      searchSympathy: true,
    });
    expect(update.moves.find((m) => m.ticker === "AMD")).toMatchObject({
      sympathy: { driver: "NVDA", sentiment: -8 },
      direct: { driver: "AMD", sentiment: -9 },
    });
    expect((await runResearch(cache(), work, now)).usage.requests).toBe(0);
  });

  it("lets both stories survive even when the peer score is higher or opposes the price move", async () => {
    const findings = [
      {
        ticker: "AMD",
        direct: { ...web, driver: "AMD", sentiment: 2, url: article.url },
        sympathy: {
          ...web,
          driver: "MU",
          sentiment: -10,
          reason: "Memory pricing could weaken the chip cycle.",
        },
      },
    ];
    const payload = await result({ findings }, source).json();
    payload.output[0].action.sources.push({ url: article.url });
    request.mockResolvedValueOnce(Response.json(payload));
    const work = {
      ...task,
      articles: [],
      moves: [{ ticker: "AMD", percent: 6.283 }],
    };
    const first = await runResearch(cache(), work, now);
    expect(first.moves[0]).toMatchObject({
      direct: { sentiment: 2 },
      sympathy: { sentiment: -10, driver: "MU" },
    });
    expect(request.mock.calls[0][1].body).not.toMatch(/changePercent|6\.28/);
    const later = await runResearch(
      cache(),
      work,
      new Date("2026-12-18T22:00:00Z"),
    );
    expect(later.usage.requests).toBe(0);
    expect(later.moves).toEqual(first.moves);
  });

  it("uses exclusive claims across simultaneous runs and releases failures for explicit retry", async () => {
    const work = { ...task, moves: [] };
    request.mockResolvedValueOnce(
      new Response("private upstream error", { status: 429 }),
    );
    const first = await runResearch(cache(), work, now);
    expect(first.warning).toContain("limit");
    expect(first).toMatchObject({
      providerBlocked: true,
      fresh: 0,
      issues: ["provider_failure"],
    });
    expect(JSON.stringify(first)).not.toContain("private upstream");
    request.mockResolvedValueOnce(result(batch, article.url));
    const both = await Promise.all([
      runResearch(cache(), work, now),
      runResearch(cache(), work, now),
    ]);
    expect(both.reduce((n, r) => n + r.usage.requests, 0)).toBe(1);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("preserves cached reads and prevents unapproved claims and requests", async () => {
    vi.spyOn(policy, "permitsSharedPrompt").mockReturnValue(false);
    const store = cache();
    const claim = vi.spyOn(store, "claim");
    const saved = await store.claim(articleKey(article.url));
    await saved?.finish(review);
    claim.mockClear();
    const blocked = await runResearch(store, task, now);
    expect(blocked.warning).toContain("not authorized");
    expect(blocked.usage.requests).toBe(0);
    expect(blocked.articles[article.url]).toEqual(review);
    expect(claim).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(
      (await runResearch(store, { action: "read", urls: [], tickers: [] }, now))
        .warning,
    ).toBeUndefined();
  });

  it("keeps unsupported topics local without blocking eligible issuers", async () => {
    request.mockResolvedValueOnce(result({ findings: [empty] }, source));
    const response = await runResearch(
      cache(),
      {
        ...task,
        articles: [{ ...article, subjects: ["PRIVATE"] }],
        moves: [{ ticker: "PRIVATE", percent: 4.56789 }, moves[0]],
      },
      now,
    );
    expect(response.issues).toContain("processing_restriction");
    expect(response.moves.map((m) => m.ticker)).toEqual(["NVDA"]);
    expect(response.fresh).toBe(1);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][1].body).not.toMatch(
      /PRIVATE|4\.56789|news\.test/,
    );
  });

  it("refuses an uncited URL or a stale independent article and leaves the score unclaimed", async () => {
    const work = { ...task, moves: [] };
    request
      .mockResolvedValueOnce(result(batch, source))
      .mockResolvedValueOnce(
        result(
          {
            articles: [
              { ...batch.articles[0], publishedAt: "2026-12-15T17:00:00Z" },
            ],
          },
          article.url,
        ),
      )
      .mockResolvedValueOnce(result(batch, article.url));
    for (let i = 0; i < 2; i++) {
      const absent = await runResearch(cache(), work, now);
      expect(absent).toMatchObject({
        fresh: 0,
        articles: {},
        issues: ["insufficient_evidence"],
      });
    }
    expect(
      (await runResearch(cache(), work, now)).articles[article.url],
    ).toEqual(review);
  });

  it("keeps valid peer checks even when one issuer is missing from a model response", async () => {
    request.mockResolvedValueOnce(result({ findings: [empty] }, source));
    const partial = await runResearch(cache(), { ...task, articles: [] }, now);
    expect(partial.moves.map((m) => m.ticker)).toEqual(["NVDA"]);
    expect(partial.issues).toContain("model_failure");
    expect(partial.fresh).toBe(1);
  });

  it("requires explicit web tool completion for issuer and article reviews", async () => {
    const missingStatus = await result(
      { findings: [empty], ...batch },
      article.url,
    ).json();
    delete missingStatus.output[0].status;
    request.mockImplementation(async () => Response.json(missingStatus));
    const blocked = await runResearch(cache(), task, now);
    expect(blocked).toMatchObject({
      fresh: 0,
      moves: [],
      articles: {},
      issues: ["model_failure"],
    });
    expect(
      (
        await runResearch(
          cache(),
          { action: "read", urls: [article.url], tickers: ["NVDA"] },
          now,
        )
      ).reused,
    ).toBe(0);
  });

  it("does not save a check when the requested search failed or no complete rows came back", async () => {
    const failed = await result({ findings: [empty] }, source).json();
    failed.output[0].status = "failed";
    request
      .mockResolvedValueOnce(Response.json(failed))
      .mockResolvedValueOnce(result({ findings: [] }, source));
    for (let i = 0; i < 2; i++) {
      expect(
        await runResearch(cache(), { ...task, articles: [] }, now),
      ).toMatchObject({
        moves: [],
        fresh: 0,
        issues: ["model_failure"],
      });
    }
  });
  it("never falls back to the heatmap key", async () => {
    vi.stubEnv("OPENAI_DESK_INTEL_API_KEY", "");
    expect((await runResearch(cache(), task, now)).warning).toContain(
      "dedicated",
    );
    vi.stubEnv("OPENAI_DESK_INTEL_API_KEY", "heatmap-test");
    expect((await runResearch(cache(), task, now)).warning).toContain(
      "dedicated",
    );
    expect(request).not.toHaveBeenCalled();
  });
});

it("normalizes tracked URLs without merging distinct article IDs", () => {
  expect(articleUrl("https://news.test/x?utm_source=y&id=1#foo")).toBe(
    "https://news.test/x?id=1",
  );
  expect(articleUrl("javascript:alert(1)")).toBeNull();
});

it("finds all equity moves across accounts, correcting short direction and ignoring option premiums", () => {
  const row = {
    ticker: "MSFT",
    dayPercent: 3,
    side: "short" as const,
    dayPnl: null,
    unexplained: false,
  };
  const account = {
    id: "a",
    title: "A",
    brokerageName: null,
    openCount: 1,
    dayPnl: null,
    dayPercent: null,
    contributors: [],
  };
  const book = emptyBookImpact(null, {
    accounts: [
      {
        ...account,
        openPositions: [
          { ...row, id: "1" },
          { ...row, id: "2", ticker: "AAPL270115C00200000" },
        ],
      },
      {
        ...account,
        id: "b",
        openPositions: [
          { ...row, id: "3", ticker: "AMD", dayPercent: -5 },
          { ...row, id: "4", dayPercent: 1, ticker: "XYZ" },
        ],
      },
    ],
  });
  expect(stockMoves(book)).toEqual([
    { ticker: "AMD", percent: 5 },
    { ticker: "MSFT", percent: -3 },
    { ticker: "XYZ", percent: -1 },
  ]);
  expect(stockMoves({ ...book, stale: true })).toEqual([]);
});

const feed = (
  url: string,
  driver: string,
  subject: string,
  eventType = "Update",
) =>
  ({
    article: { ...article, url },
    subjects: [driver],
    eventType,
    sentiment: "positive",
    impacts: [
      {
        ticker: subject,
        score: 9,
        reason: subject === driver ? null : "theme",
        reaction: null,
      },
    ],
  }) as unknown as Parameters<typeof holdingStories>[3][number];

it("reserves space for peer earnings when direct news fills the feed", () => {
  const rows = [
    feed(article.url, "AMD", "AMD"),
    feed(source, "AMD", "AMD"),
    feed("https://news.test/sector", "INTC", "AMD"),
    feed("https://news.test/memory", "MU", "AMD", "Earnings"),
  ];
  expect(researchArticles(rows, ["AMD"]).map((a) => a.subjects)).toEqual([
    ["AMD"],
    ["MU"],
  ]);
});

it("groups every scored article per holding and merges duplicate feed and search URLs only within that ticker", () => {
  const book = emptyBookImpact(null, {
    persistence: "supabase",
    openTickers: ["AMD", "NVDA", "AVGO"],
  });
  const stories = [
    feed(article.url, "NVDA", "NVDA"),
    feed(source, "AMD", "AMD"),
    feed("https://news.test/extra", "AMD", "AMD"),
  ];
  const data = {
    moves: [
      {
        kind: "move" as const,
        ticker: "AMD",
        checkedAt: now.toISOString(),
        direct: { ...web, driver: "AMD", sentiment: 4 },
        sympathy: null,
      },
    ],
    articles: {
      [article.url]: {
        ...review,
        ratings: [
          ...review.ratings,
          {
            ...rating,
            ticker: "AVGO",
            sentiment: 1,
            reason: "A customer may increase orders.",
          },
        ],
      },
      [source]: {
        ...review,
        ratings: [{ ...rating, ticker: "AMD", driver: "AMD", sentiment: 4 }],
      },
      "https://news.test/extra": {
        ...review,
        ratings: [{ ...rating, ticker: "AMD", driver: "AMD", sentiment: -6 }],
      },
    },
    pending: false,
    reused: 2,
    usage: { requests: 0, searches: 0, inputTokens: 0, outputTokens: 0 },
  };
  const all = holdingStories(book, book.openTickers, [], stories, data);
  expect(all.map((group) => group.ticker)).toEqual(["NVDA", "AMD", "AVGO"]);
  expect(all[1].articles.map((item) => item.rating?.sentiment)).toEqual([
    -8, -6, 4,
  ]);
  expect(filterStories(all, "Direct").map((group) => group.ticker)).toEqual([
    "NVDA",
    "AMD",
  ]);
  expect(
    filterStories(all, "Sympathy").flatMap((s) =>
      s.articles.map((i) => [i.ticker, i.rating?.sentiment]),
    ),
  ).toEqual([
    ["AMD", -8],
    ["AVGO", 1],
  ]);
  const quiet = {
    ...data,
    moves: [],
    articles: { [source]: { ...review, ratings: [] } },
  };
  expect(holdingStories(book, ["AMD"], [], stories, quiet)).toEqual([]);
});

it("ranks tickers by the strongest visible absolute sentiment in each filter", () => {
  const book = emptyBookImpact(null, {
    persistence: "supabase",
    openTickers: ["AMD", "NVDA", "MU", "AMAT", "AVGO", "INTC"],
  });
  const rows = [
    feed("https://news.test/memory", "MU", "MU"),
    feed("https://news.test/equipment", "AMAT", "AMAT"),
    feed("https://news.test/chips", "NVDA", "NVDA"),
    feed("https://news.test/cpu", "AMD", "AMD"),
    feed("https://news.test/network", "AVGO", "AVGO"),
    feed("https://news.test/feed-only", "INTC", "INTC"),
  ];
  const scores = [
    [
      { ticker: "AMAT", sentiment: -2 },
      { ticker: "MU", sentiment: 8 },
    ],
    [
      { ticker: "AMAT", sentiment: 1 },
      { ticker: "NVDA", sentiment: -7 },
    ],
    [{ ticker: "NVDA", sentiment: 9 }],
    [{ ticker: "AMD", sentiment: -10 }],
    [{ ticker: "AVGO", sentiment: 0 }],
  ];
  const articles: Record<string, ArticleReview> = {};
  scores.forEach((ratings, index) => {
    articles[rows[index].article.url] = {
      kind: "article",
      ratings: ratings.map((r) => ({
        ...rating,
        driver: rows[index].subjects[0],
        ...r,
      })),
    };
  });
  const stories = holdingStories(book, book.openTickers, [], rows, {
    articles,
    moves: [],
    pending: false,
    reused: 5,
    usage: { requests: 0, searches: 0, inputTokens: 0, outputTokens: 0 },
  });
  const visible = (filter: Parameters<typeof filterStories>[1]) =>
    filterStories(stories, filter).map((s) =>
      s.articles.map((i) => i.rating?.sentiment),
    );
  expect(visible("All")).toEqual([
    [-10],
    [9, -7],
    [8],
    [-2, 1],
    [0],
    [undefined],
  ]);
  expect(visible("Sympathy")).toEqual([[-7], [-2]]);
  expect(visible("Direct")).toEqual([[-10], [9], [8], [1], [0], [undefined]]);
});

it("includes after-close news from the previous trading session", () => {
  expect(researchSession(new Date("2026-12-21T14:00:00Z"))).toEqual({
    date: "2026-12-21",
    since: "2026-12-18T21:00:00.000Z",
  });
});
