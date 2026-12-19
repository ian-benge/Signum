/** @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  filterAndSortMaterialNews,
  HeadlineFeed,
} from "@/components/dashboard/HeadlineFeed";
import type { IntelligenceEvent } from "@/lib/intelligence/types";

function event(
  overrides: Partial<IntelligenceEvent> & Pick<IntelligenceEvent, "id" | "title">,
): IntelligenceEvent {
  const publishedAt = overrides.publishedAt ?? "2026-08-16T14:00:00.000Z";
  return {
    clusterId: overrides.id,
    summary: undefined,
    eventType: "other",
    eventTypeLabel: "Other",
    publishedAt,
    novelty: "new",
    materialityScore: 40,
    sentiment: "unscored",
    sentimentNote: null,
    confidence: "unknown",
    tickers: [],
    themes: [],
    sectors: [],
    secondOrder: [],
    sources: [
      {
        id: overrides.id,
        title: overrides.title,
        url: "https://example.com",
        publishedAt,
        sourceClass: "wire",
        providerName: "demo",
        sourceQuality: "secondary",
      },
    ],
    representative: {
      id: overrides.id,
      title: overrides.title,
      url: "https://example.com",
      publishedAt,
      sourceClass: "wire",
      providerName: "demo",
      sourceQuality: "secondary",
    },
    memberCount: 1,
    coverageNotes: null,
    marketReaction: [],
    ...overrides,
  };
}

describe("HeadlineFeed", () => {
  afterEach(() => {
    cleanup();
  });
  it("shows an empty state with a search link when no headlines exist", () => {
    render(<HeadlineFeed headlines={[]} events={[]} gaps={[]} />);
    expect(screen.getByText(/No material headlines are available/i)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /Open headline search/i }).getAttribute("href"),
    ).toBe("/news");
  });

  it("surfaces coverage gaps instead of hiding missing sources", () => {
    render(
      <HeadlineFeed
        headlines={[]}
        events={[]}
        gaps={[
          {
            code: "finnhub_unkeyed",
            message: "Finnhub is not keyed. Company-tagged headlines are limited.",
          },
        ]}
      />,
    );
    expect(screen.getByText(/Finnhub is not keyed/)).toBeTruthy();
  });

  it("lists newer headlines above older ones by default", () => {
    render(
      <HeadlineFeed
        headlines={[]}
        coverageTickers={["RSP"]}
        events={[
          event({
            id: "early",
            title: "Early-morning wrap",
            materialityScore: 69,
            publishedAt: "2026-08-16T09:15:00.000Z",
            tickers: [
              {
                ticker: "RSP",
                name: null,
                role: "primary",
                confidence: "high",
                method: "provider",
              },
            ],
          }),
          event({
            id: "later",
            title: "Later dividend note",
            materialityScore: 40,
            publishedAt: "2026-08-16T13:15:00.000Z",
          }),
        ]}
      />,
    );
    const articles = screen.getAllByRole("article");
    expect(articles[0]?.textContent).toMatch(/Later dividend note/);
    expect(articles[1]?.textContent).toMatch(/Early-morning wrap/);
  });

  it("can reverse to oldest first", () => {
    render(
      <HeadlineFeed
        headlines={[]}
        events={[
          event({
            id: "early",
            title: "Early-morning wrap",
            publishedAt: "2026-08-16T09:15:00.000Z",
          }),
          event({
            id: "later",
            title: "Later dividend note",
            publishedAt: "2026-08-16T13:15:00.000Z",
          }),
        ]}
      />,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Sort headlines" }), {
      target: { value: "oldest" },
    });
    const articles = screen.getAllByRole("article");
    expect(articles[0]?.textContent).toMatch(/Early-morning wrap/);
    expect(articles[1]?.textContent).toMatch(/Later dividend note/);
  });

  it("can rank by impact instead of recency", () => {
    render(
      <HeadlineFeed
        headlines={[]}
        events={[
          event({
            id: "low",
            title: "Low-impact coverage note",
            materialityScore: 40,
            publishedAt: "2026-08-16T14:15:00.000Z",
          }),
          event({
            id: "high",
            title: "High-impact filing",
            materialityScore: 78,
            publishedAt: "2026-08-16T13:00:00.000Z",
          }),
        ]}
      />,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Sort headlines" }), {
      target: { value: "impact" },
    });
    const articles = screen.getAllByRole("article");
    expect(articles[0]?.textContent).toMatch(/High-impact filing/);
    expect(articles[1]?.textContent).toMatch(/Low-impact coverage note/);
  });

  it("filters to high-impact headlines when requested", () => {
    render(
      <HeadlineFeed
        headlines={[]}
        events={[
          event({ id: "high", title: "High-impact filing", materialityScore: 78 }),
          event({ id: "low", title: "Low-impact wrap", materialityScore: 40 }),
        ]}
      />,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Filter by impact" }), {
      target: { value: "high" },
    });
    expect(screen.getByText("High-impact filing")).toBeTruthy();
    expect(screen.queryByText("Low-impact wrap")).toBeNull();
  });

  it("hides SEC filings by default and keeps coverage from the same event", () => {
    const filing = {
      ...event({ id: "filing", title: "ACME Corp – Form 10-Q" }).representative,
      providerName: "edgar",
      sourceClass: "primary" as const,
      url: "https://www.sec.gov/Archives/edgar/data/1/acme.htm",
    };
    const coverage = event({ id: "coverage", title: "Acme reports quarterly results" }).representative;
    const secNews = event({
      id: "press-release", title: "SEC announces a new proposal", eventType: "regulatory",
    });
    secNews.representative.url = "https://www.sec.gov/newsroom/press-releases/1";
    render(
      <HeadlineFeed
        headlines={[]}
        events={[
          event({ id: "cluster", title: filing.title, eventType: "filing", representative: filing, sources: [filing, coverage], memberCount: 2 }),
          event({ id: "rates", title: "Treasury yields ease", eventType: "rates" }),
          secNews,
        ]}
      />,
    );
    const category = screen.getByRole("combobox", { name: "Filter by category" });
    expect(screen.queryByRole("link", { name: filing.title })).toBeNull();
    expect(screen.getByRole("link", { name: coverage.title }).getAttribute("href")).toBe(coverage.url);
    expect(screen.getByRole("link", { name: secNews.title })).toBeTruthy();

    fireEvent.change(category, { target: { value: "earnings" } });
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByRole("link", { name: coverage.title })).toBeTruthy();

    fireEvent.change(category, { target: { value: "sec" } });
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByRole("link", { name: filing.title })).toBeTruthy();

    fireEvent.change(category, { target: { value: "all" } });
    expect(screen.getAllByRole("article")).toHaveLength(3);
  });

  it("recognizes SEC archive links and news topics in the fallback feed", () => {
    const base = {
      publishedAt: "2026-08-16T14:00:00.000Z",
      retrievedAt: "2026-08-16T14:01:00.000Z",
      tickers: [],
      providerName: "wire",
      sourceClass: "wire" as const,
      sourceQuality: "secondary" as const,
    };
    render(<HeadlineFeed headlines={[
      { ...base, id: "filing", title: "Form 4 for Acme", url: "https://www.sec.gov/Archives/edgar/data/1/form4.htm" },
      { ...base, id: "deals", title: "Acme to buy a rival", url: "https://example.com/deal" },
    ]} />);
    expect(screen.queryByRole("link", { name: "Form 4 for Acme" })).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Filter by category" }), {
      target: { value: "deals" },
    });
    expect(screen.getByRole("link", { name: "Acme to buy a rival" })).toBeTruthy();
  });
});

describe("filterAndSortMaterialNews", () => {
  it("keeps last-hour items and drops older ones", () => {
    const now = new Date("2026-08-16T15:00:00.000Z");
    const rows = filterAndSortMaterialNews(
      [
        event({
          id: "fresh",
          title: "Fresh",
          publishedAt: "2026-08-16T14:20:00.000Z",
          materialityScore: 50,
        }),
        event({
          id: "old",
          title: "Old",
          publishedAt: "2026-08-16T10:00:00.000Z",
          materialityScore: 90,
        }),
      ],
      new Set(),
      "last hour",
      "all",
      "newest",
      now,
    );
    expect(rows.map((row) => row.id)).toEqual(["fresh"]);
  });

  it("orders by published time, newest or oldest, independent of impact", () => {
    const rows = [
      event({
        id: "early",
        title: "Early",
        publishedAt: "2026-08-16T09:15:00.000Z",
        materialityScore: 90,
      }),
      event({
        id: "later",
        title: "Later",
        publishedAt: "2026-08-16T13:15:00.000Z",
        materialityScore: 40,
      }),
    ];
    expect(
      filterAndSortMaterialNews(rows, new Set(), "", "all", "newest").map((row) => row.id),
    ).toEqual(["later", "early"]);
    expect(
      filterAndSortMaterialNews(rows, new Set(), "", "all", "oldest").map((row) => row.id),
    ).toEqual(["early", "later"]);
    expect(
      filterAndSortMaterialNews(rows, new Set(), "", "all", "impact").map((row) => row.id),
    ).toEqual(["early", "later"]);
  });
});
