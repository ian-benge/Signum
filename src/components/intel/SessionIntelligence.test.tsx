/** @vitest-environment jsdom */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { emptyBookImpact } from "@/lib/dashboard/book-impact";
import type {
  IntelligenceEvent,
  ResolvedEntity,
} from "@/lib/intelligence/types";
import { SessionIntelligence } from "./SessionIntelligence";

const actualPublication = "2026-12-10T18:15:00.000Z";
const book = emptyBookImpact(null, {
  persistence: "supabase",
  asOf: "2026-12-10T19:00:00Z",
  openCount: 1,
  openTickers: ["NVDA"],
});

function event(
  ticker: string,
  title: string,
  publishedAt = actualPublication,
): IntelligenceEvent {
  const representative = {
    id: ticker,
    title,
    summary: `${ticker} provided details about the latest quarter and its sales outlook.`,
    publishedAt,
    publisher: "Example News",
    providerName: "example",
    url: `https://example.com/${ticker.toLowerCase()}`,
    sourceClass: "wire" as const,
    sourceQuality: "secondary" as const,
  };
  const entity: ResolvedEntity = {
    ticker,
    name: null,
    role: "primary",
    method: "provider",
    confidence: "high",
  };
  return {
    id: ticker,
    clusterId: ticker,
    title,
    eventType: "earnings",
    eventTypeLabel: "Earnings",
    publishedAt: "2026-12-10T18:30:00.000Z",
    novelty: "new",
    materialityScore: 70,
    sentiment: "neutral",
    sentimentNote: null,
    confidence: "probable",
    tickers: [entity],
    themes: [],
    sectors: [],
    secondOrder: [],
    sources: [representative],
    representative,
    memberCount: 1,
    coverageNotes: null,
    marketReaction: [],
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("only reads saved research on load and keeps generation behind an admin click", async () => {
  const article = event("NVDA", "Nvidia reports higher revenue");
  const actions: string[] = [];
  const rating = {
    confidence: "high",
    driver: "NVDA",
    sentiment: 8,
    reason: "Revenue grew faster than forecasts.",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path !== "/api/intel/research")
        return Response.json({ events: [article] });
      const body = JSON.parse(String(init?.body));
      actions.push(body.action);
      return Response.json({
        articles: {
          [article.representative.url]: {
            kind: "article",
            ratings: [{ ...rating, ticker: "NVDA" }],
          },
        },
        moves: [],
        reused: 1,
        usage: { requests: 0, searches: 0, inputTokens: 0, outputTokens: 0 },
      });
    }),
  );
  const props = {
    book,
    events: [article],
    live: true,
    onSelectSymbol: vi.fn(),
  };
  const view = render(<SessionIntelligence {...props} researchAccess="read" />);
  expect(
    await screen.findByText(/Revenue grew faster than forecasts/),
  ).toBeTruthy();
  expect(screen.getByText("+8/10")).toBeTruthy();
  expect(actions).toEqual(["read"]);
  expect(screen.queryByRole("button", { name: "Research moves" })).toBeNull();
  view.rerender(<SessionIntelligence {...props} researchAccess="admin" />);
  fireEvent.click(screen.getByRole("button", { name: "Research moves" }));
  await waitFor(() =>
    expect(screen.getByText(/No new API requests/)).toBeTruthy(),
  );
  expect(actions.filter((action) => action === "research")).toHaveLength(1);
});

it("keeps the best material story per holding and suppresses unsupported peer matches", () => {
  const select = vi.fn();
  const source = [
    {
      ...event("NVDA", "Nvidia lifts guidance"),
      sentiment: "positive" as const,
    },
    event("AMD", "AMD releases earnings"),
    event("KO", "Coca-Cola announces a distribution agreement"),
    event("NVDA", "Stocks making the biggest moves midday: Nvidia and more"),
  ];
  render(
    <SessionIntelligence
      book={book}
      events={source}
      live={false}
      onSelectSymbol={select}
    />,
  );
  expect(
    screen
      .getAllByRole("heading", { level: 5 })
      .map((h) => h.textContent?.trim()),
  ).toEqual(["Nvidia lifts guidance"]);
  const direct = screen.getByText("Nvidia lifts guidance").closest("li")!;
  expect(direct.querySelector("time")?.dateTime).toBe(actualPublication);
  expect(within(direct).getByText("Example News")).toBeTruthy();
  fireEvent.click(within(direct).getByRole("button", { name: "NVDA" }));
  expect(select).toHaveBeenCalledExactlyOnceWith("NVDA");
});

it("updates the ticker feed without displaying a weak peer story or making a model request", async () => {
  const fetchNews = vi.fn(async (url: string) =>
    url.startsWith("/api/news?")
      ? Response.json({
          events: [
            event("AMD", "AMD reports quarterly results"),
            { ...event("NVDA", "NVDA beats estimates"), sentiment: "positive" },
          ],
        })
      : Response.json({ source: "provider", bars: [] }),
  );
  vi.stubGlobal("fetch", fetchNews);
  const view = render(
    <SessionIntelligence book={book} live onSelectSymbol={vi.fn()} />,
  );
  expect(await screen.findByText("NVDA beats estimates")).toBeTruthy();
  expect(screen.queryByText("AMD reports quarterly results")).toBeNull();
  const url = new URL(fetchNews.mock.calls[0][0], "http://localhost");
  expect(url.searchParams.get("ticker")?.split(",")).toEqual(
    expect.arrayContaining(["AMD", "NVDA"]),
  );
  expect(
    fetchNews.mock.calls.every(
      ([request]) =>
        request.startsWith("/api/news?") ||
        request.startsWith("/api/market/bars?"),
    ),
  ).toBe(true);
  view.rerender(
    <SessionIntelligence
      book={{ ...book, openCount: 0, openTickers: [] }}
      live
      onSelectSymbol={vi.fn()}
    />,
  );
  expect(screen.getByText("No open positions to follow.")).toBeTruthy();
  expect(screen.queryByText("NVDA beats estimates")).toBeNull();
});

it("shows the observed post-publication move without assigning an AI score to a feed item", async () => {
  const article = {
    ...event("NVDA", "Nvidia beats earnings estimates"),
    sentiment: "positive" as const,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: string) => {
      const url = new URL(request, "http://localhost");
      if (url.pathname === "/api/news")
        return Response.json({ events: [article] });
      const isMarket = url.searchParams.get("symbol") === "SPY";
      return Response.json({
        source: "provider",
        bars: [
          { barStart: "2026-12-10T18:00:00Z", close: 100 },
          { barStart: "2026-12-10T18:30:00Z", close: isMarket ? 101 : 107 },
        ],
      });
    }),
  );

  render(
    <SessionIntelligence
      book={{ ...book, asOf: "2026-12-10T19:00:00Z" }}
      events={[article]}
      live
      onSelectSymbol={vi.fn()}
    />,
  );

  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "NVDA" }).getAttribute("title"),
    ).toContain("+6.00 pp vs SPY"),
  );
  expect(screen.queryByText(/\/10$/)).toBeNull();
});

it("groups articles by affected ticker and preserves each score through filtering", async () => {
  const article = {
    publishedAt: actualPublication,
    driver: "NVDA",
    title: "Chip order cut",
    url: "https://news.test/chips",
    confidence: "high",
    sentiment: -9,
    reason: "Nvidia faces weaker orders.",
    summary: "The customer reduced orders.",
  };
  const row = (
    ticker: string,
    direct: object | null,
    sympathy: object | null = null,
  ) => ({
    ticker,
    direct,
    sympathy,
    checkedAt: actualPublication,
    kind: "move",
  });
  const moves = [
    row("SPY", {
      ...article,
      driver: "SPY",
      title: "Stocks fall as yields rise",
      url: "https://news.test/macro",
      reason: "Higher yields weighed on stocks.",
      summary: "The ten-year yield rose after the release.",
    }),
    row("NVDA", article),
    row(
      "AMD",
      {
        ...article,
        driver: "AMD",
        title: "AMD wins contract",
        url: "https://news.test/amd",
        reason: "Higher orders support AMD’s guidance.",
        sentiment: 2,
      },
      {
        ...article,
        sentiment: -8,
        reason: "The order cut also affects AMD’s customers.",
      },
    ),
    row("MSFT", null),
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url === "/api/intel/research"
        ? Response.json({ articles: {}, moves, usage: { requests: 0 } })
        : Response.json({ events: [] }),
    ),
  );
  const data = {
    ...book,
    openTickers: ["NVDA", "AMD", "MSFT"],
    contributors: [
      {
        ticker: "AMD",
        side: "long" as const,
        dayPercent: -4.75,
        dayPnl: -10,
        unexplained: true,
      },
      {
        ticker: "MSFT",
        side: "long" as const,
        dayPercent: 3.25,
        dayPnl: 20,
        unexplained: true,
      },
    ],
  };
  const { fixtureQuotes } = await import("@/lib/fixtures/dashboard");
  const tape = [{ ...fixtureQuotes[0], changePercent: -0.72 }];
  const props = {
    book: data,
    live: true,
    researchAccess: "read" as const,
    onSelectSymbol: vi.fn(),
  };
  const view = render(<SessionIntelligence {...props} tape={tape} />);
  expect(
    await screen.findByText("Higher yields weighed on stocks."),
  ).toBeTruthy();
  expect(screen.getByText("−0.72%")).toBeTruthy();
  expect(
    screen.getByText("The ten-year yield rose after the release."),
  ).toBeTruthy();
  const groups = within(
    screen.getByRole("list", { name: "Catalysts by holding" }),
  ).getAllByRole("listitem");
  expect(groups).toHaveLength(2);
  expect(within(groups[0]).getByText("−9/10")).toBeTruthy();
  expect(screen.getByLabelText("SPY AI sentiment −9 out of 10")).toBeTruthy();
  const amd = within(groups[1]);
  expect(amd.getByText("2 articles")).toBeTruthy();
  expect(amd.getAllByRole("heading", { level: 4 })).toHaveLength(1);
  expect(amd.getByText("−4.75%")).toBeTruthy();
  const articles = amd.getAllByRole("article");
  expect(within(articles[0]).getByText("Chip order cut")).toBeTruthy();
  expect(within(articles[0]).getByText("−8/10")).toBeTruthy();
  expect(within(articles[1]).getByText("AMD wins contract")).toBeTruthy();
  expect(within(articles[1]).getByText("+2/10")).toBeTruthy();
  expect(screen.getByText(/Sympathy via/)).toBeTruthy();
  expect(screen.getByText(/Against today’s move/)).toBeTruthy();
  expect(screen.getByText(/3 of 3 checked · 2 with news/)).toBeTruthy();
  expect(screen.getByText(/No verified link · 1 holding/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Sympathy 1/ }));
  expect(screen.getByText("1 article")).toBeTruthy();
  expect(screen.getByText("−8/10")).toBeTruthy();
  expect(screen.queryByText("+2/10")).toBeNull();
  expect(screen.queryByText("AMD wins contract")).toBeNull();
  expect(screen.queryByText("Nvidia faces weaker orders.")).toBeNull();
  expect(screen.getByText(/order cut also affects/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Direct 2/ }));
  expect(screen.getByText("AMD wins contract")).toBeTruthy();
  expect(screen.queryByText(/order cut also affects/)).toBeNull();
  view.rerender(
    <SessionIntelligence
      {...props}
      tape={[{ ...tape[0], changePercent: 0.4 }]}
    />,
  );
  expect(screen.queryByText("Higher yields weighed on stocks.")).toBeNull();
});

it("keeps a ticker's scores together at the preview boundary and formats neutral and maximum values", async () => {
  const openTickers = ["AMD", "MU", "NVDA", "INTC"];
  const moves = openTickers.map((ticker, index) => {
    const direct = {
      title: ticker + " results",
      driver: ticker,
      sentiment: [10, -10, 4, 0][index],
      url: "https://news.test/" + ticker,
      publishedAt: actualPublication,
      confidence: "high",
      reason: "Reported pricing guidance.",
    };
    return {
      ticker,
      direct,
      sympathy:
        ticker === "NVDA"
          ? {
              ...direct,
              driver: "MU",
              title: "Peer outlook",
              url: "https://news.test/peer",
              sentiment: -1,
            }
          : null,
    };
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url === "/api/intel/research"
        ? Response.json({ articles: {}, moves, usage: { requests: 0 } })
        : Response.json({ events: [] }),
    ),
  );
  render(
    <SessionIntelligence
      book={{ ...book, openTickers, openCount: openTickers.length }}
      live
      researchAccess="read"
      onSelectSymbol={vi.fn()}
    />,
  );
  expect(await screen.findByText("+10/10")).toBeTruthy();
  expect(screen.getByText("−10/10")).toBeTruthy();
  expect(screen.getByText("+4/10")).toBeTruthy();
  expect(screen.getByText("−1/10")).toBeTruthy();
  expect(screen.queryByText("0/10")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show 1 more holding" }));
  expect(screen.getByText("0/10")).toBeTruthy();
  expect(screen.getAllByRole("article")).toHaveLength(5);
  expect(screen.getByRole("button", { name: "All 4" })).toBeTruthy();
});

it("resumes a rate-limited batch and covers every unique underlying with SPY once", async () => {
  const batches: string[][] = [];
  let paused = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url !== "/api/intel/research") return Response.json({ events: [] });
      const work = JSON.parse(String(init?.body));
      if (work.action === "research") {
        if (batches.length === 1 && !paused) {
          paused = true;
          return Response.json({ retryAfterSec: 1 }, { status: 429 });
        }
        batches.push(work.tickers);
      }
      return Response.json({
        articles: {},
        moves: [],
        usage: { requests: 0, searches: 0, inputTokens: 0, outputTokens: 0 },
        reused: 0,
      });
    }),
  );
  render(
    <SessionIntelligence
      book={{
        ...book,
        contributors: [
          {
            ticker: "NVDA",
            side: "long",
            dayPercent: -9,
            dayPnl: -150,
            unexplained: true,
          },
        ],
        openTickers: [
          "MSFT",
          "SPY",
          "AMD",
          "AMD",
          "IBM",
          "INTC",
          "NVDA",
          "AAPL270115C00100000",
        ],
      }}
      live
      researchAccess="admin"
      onSelectSymbol={vi.fn()}
    />,
  );
  expect(await screen.findByText(/Run Research moves to check/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Research moves" }));
  expect(await screen.findByText(/Resuming in 1s/)).toBeTruthy();
  await waitFor(
    () =>
      expect(batches).toEqual([
        // Batch membership must not encode the magnitude of price changes.
        ["SPY", "AAPL", "AMD", "IBM", "INTC"],
        ["MSFT", "NVDA"],
      ]),
    { timeout: 3000 },
  );
});

it.each([1, 5])(
  "finishes eligible batches after a restriction and reports %i empty checks without claiming new findings",
  async (count) => {
    const tickers =
      count === 1 ? ["NVDA"] : ["AAPL", "AMD", "NVDA", "MSFT", "TSLA"];
    const attempts: string[][] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string, init?: RequestInit) => {
        if (path !== "/api/intel/research")
          return Response.json({ events: [] });
        const body = JSON.parse(String(init?.body));
        if (body.action === "research") attempts.push(body.tickers);
        const completed =
          body.action === "research"
            ? body.tickers.filter((t: string) => t !== "SPY").length
            : 0;
        return Response.json({
          articles: {},
          moves: [],
          reused: 0,
          pending: false,
          fresh: completed,
          withoutEvidence: completed,
          warning:
            attempts.length === 1 && body.action === "research"
              ? "Some topics are not authorized."
              : undefined,
          usage: {
            requests: completed ? 1 : 0,
            searches: completed,
            inputTokens: 1,
            outputTokens: 1,
          },
        });
      }),
    );
    render(
      <SessionIntelligence
        book={{ ...book, openTickers: tickers }}
        live
        researchAccess="admin"
        onSelectSymbol={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Research moves" }));
    await waitFor(() =>
      expect(
        screen.getByText(/completed without a new verified catalyst/),
      ).toBeTruthy(),
    );
    expect(attempts).toHaveLength(Math.ceil(count / 4));
    expect(screen.getByText(/Some topics are not authorized/)).toBeTruthy();
    expect(
      screen.queryByText(/fresh review|Run again|Run Research moves to check/),
    ).toBeNull();
  },
);
