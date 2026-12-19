"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { Panel } from "@/components/ui/Panel";
import type { DashboardBookImpact } from "@/lib/dashboard/book-impact";
import { pollWhileVisible } from "@/lib/dashboard/visible-poll";
import {
  IMPACT_BAR_MINUTES,
  IMPACT_LOOKBACK_MS,
  type ImpactPriceHistory,
} from "@/lib/intelligence/holdings-impact";
import {
  holdingsNewsTickers,
  selectHoldingsHeadlines,
} from "@/lib/intelligence/holdings-news";
import type { IntelligenceEvent } from "@/lib/intelligence/types";
import type { NormalizedBar, NormalizedQuote } from "@/lib/providers/types";
import { cn } from "@/lib/utils/cn";
import {
  formatMarketDateTime,
  formatMarketTime,
  formatSignedNumber,
  formatSignedPercent,
  marketToneClass,
} from "@/lib/utils/format";
import {
  agreesWithMove,
  bookSymbols,
  stockMoves,
  type Rating,
} from "@/lib/desk-intel/research";
import { researchSession } from "@/lib/desk-intel/research-window";
import {
  holdingStories,
  filterStories,
  type CatalystFilter,
  marketContext,
  sourceName,
  type HoldingArticle,
  type HoldingGroup,
} from "@/lib/desk-intel/briefing";
import { quoteChangePercent } from "@/lib/domain/market-math";
import { useDeskResearch } from "./DeskResearch";

const NEWS_POLL_MS = 5 * 60_000;
const PRICE_TICKER_LIMIT = 5;
const EMPTY_TAPE: NormalizedQuote[] = [];
const PREVIEW_COUNT = 3;
type SelectSymbol = (ticker: string) => void;

function Publication({ value }: { value: string }) {
  return (
    <time dateTime={value}>
      {value.length === 10 ? value : formatMarketDateTime(value)}
    </time>
  );
}

function SentimentScore({
  ticker,
  rating,
}: {
  ticker: string;
  rating: Rating;
}) {
  const { sentiment, confidence } = rating;
  const signed =
    (sentiment > 0 ? "+" : sentiment < 0 ? "−" : "") + Math.abs(sentiment);
  return (
    <strong
      title={`AI sentiment for ${ticker} · ${confidence} confidence`}
      aria-label={`${ticker} AI sentiment ${signed} out of 10`}
      className={cn(
        "inline-flex min-w-[3.6rem] shrink-0 items-center justify-center whitespace-nowrap rounded border border-[color-mix(in_oklab,currentColor_20%,transparent)] bg-[color-mix(in_oklab,currentColor_7%,transparent)] px-1.5 py-0.5 font-mono text-xs leading-4 tabular-nums",
        marketToneClass(sentiment),
      )}
    >
      {signed}/10
    </strong>
  );
}

function reactionHint({ reaction }: HoldingArticle) {
  if (!reaction) return undefined;
  return [
    `${formatSignedPercent(reaction.percent)} after publication`,
    reaction.excess != null &&
      `${formatSignedNumber(reaction.excess)} pp vs SPY`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function CatalystArticle({
  article,
  onSelect,
}: {
  article: HoldingArticle;
  onSelect: SelectSymbol;
}) {
  const { rating, ticker, percent, driver, summary, title } = article;
  const counter =
    rating &&
    rating.sentiment !== 0 &&
    percent != null &&
    percent !== 0 &&
    !agreesWithMove(rating, percent);
  return (
    <article className="min-w-0 space-y-1 py-2.5 [overflow-wrap:anywhere]">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-h-[22px] min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] leading-4 text-[var(--ib-text-muted)]">
          <span className="text-[11px] font-medium text-[var(--ib-text-secondary)]">
            {driver === ticker ? (
              "Direct"
            ) : (
              <>
                Sympathy via{" "}
                <button
                  type="button"
                  className="font-mono font-semibold text-[var(--ib-text-primary)] hover:underline"
                  data-chart-symbol={driver}
                  onClick={() => onSelect(driver)}
                >
                  {driver}
                </button>
              </>
            )}
          </span>
          <span className="border-l border-[var(--ib-border-control)] pl-1.5 leading-3">
            {article.publisher}
          </span>
          <span className="tabular-nums">
            <Publication value={article.publishedAt} />
          </span>
        </div>
        {rating ? (
          <SentimentScore ticker={ticker} rating={rating} />
        ) : (
          <span className="shrink-0 text-[10px] leading-5 text-[var(--ib-text-muted)]">
            Feed only
          </span>
        )}
      </div>
      <h5 className="text-[13px] font-semibold leading-[1.15rem]">
        <a
          href={article.url}
          target="_blank"
          rel="noopener noreferrer"
          title={reactionHint(article)}
          className="hover:underline"
        >
          {title} <ArrowUpRight aria-hidden className="inline size-3" />
        </a>
      </h5>
      {rating ? (
        <p className="text-xs leading-[1.1rem] text-[var(--ib-text-secondary)]">
          {counter && (
            <span className="mr-1 text-[11px] text-[var(--state-warning)]">
              Against today’s move ·
            </span>
          )}
          {rating.reason}
        </p>
      ) : summary && summary !== title ? (
        <p className="line-clamp-3 text-xs leading-[1.1rem] text-[var(--ib-text-secondary)]">
          {summary}
        </p>
      ) : null}
    </article>
  );
}

function HoldingCatalysts({
  group,
  onSelect,
}: {
  group: HoldingGroup;
  onSelect: SelectSymbol;
}) {
  const { ticker, percent, articles } = group;
  return (
    <li className="min-w-0">
      <div className="flex items-center justify-between gap-2 border-y border-[var(--ib-border-subtle)] bg-[var(--ib-surface-2)] px-3.5 py-1">
        <h4>
          <button
            type="button"
            data-chart-symbol={ticker}
            onClick={() => onSelect(ticker)}
            title={reactionHint(articles[0])}
            className="inline-flex min-h-6 items-baseline gap-2 font-mono text-sm font-semibold tabular-nums hover:underline"
          >
            {ticker}
            {percent != null && (
              <span className={cn("text-xs", marketToneClass(percent))}>
                {formatSignedPercent(percent)}
              </span>
            )}
          </button>
        </h4>
        <span className="text-[11px] text-[var(--ib-text-muted)]">
          {articles.length} {articles.length === 1 ? "article" : "articles"}
        </span>
      </div>
      <div className="divide-y divide-[var(--ib-border-subtle)] px-3.5">
        {articles.map((article) => (
          <CatalystArticle
            key={article.url}
            article={article}
            onSelect={onSelect}
          />
        ))}
      </div>
    </li>
  );
}

export function SessionIntelligence({
  book,
  events,
  live,
  researchAccess,
  onSelectSymbol,
  tape = EMPTY_TAPE,
  asOf,
  stale = false,
}: {
  book: DashboardBookImpact;
  events?: IntelligenceEvent[];
  live: boolean;
  researchAccess?: "admin" | "read";
  onSelectSymbol: SelectSymbol;
  tape?: NormalizedQuote[];
  asOf?: string;
  stale?: boolean;
}) {
  const holdings = useMemo(() => bookSymbols(book), [book]);
  const tickerQuery = useMemo(
    () => holdingsNewsTickers(holdings).join(","),
    [holdings],
  );
  const [news, setNews] = useState<{
    query: string;
    events: IntelligenceEvent[];
    failed: boolean;
  } | null>(null);
  const current = news?.query === tickerQuery ? news : null;
  const [priceHistory, setPriceHistory] = useState<ImpactPriceHistory>({});

  useEffect(() => {
    if (!live || !tickerQuery) return;
    return pollWhileVisible(async (signal) => {
      try {
        const params = new URLSearchParams({
          ticker: tickerQuery,
          freshness: "cached",
          limit: "100",
        });
        const response = await fetch(`/api/news?${params}`, {
          cache: "no-store",
          signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
        });
        if (!response.ok) throw new Error("News request failed");
        const payload = (await response.json()) as {
          events: IntelligenceEvent[];
          stale?: boolean;
        };
        if (!Array.isArray(payload.events))
          throw new Error("Missing headlines");
        if (!signal.aborted) {
          setNews({
            query: tickerQuery,
            events: payload.events,
            failed: payload.stale === true,
          });
        }
      } catch {
        if (!signal.aborted) {
          setNews((previous) => ({
            query: tickerQuery,
            events: previous?.query === tickerQuery ? previous.events : [],
            failed: true,
          }));
        }
      }
    }, NEWS_POLL_MS);
  }, [live, tickerQuery]);

  const combinedEvents = useMemo(
    () => [...(events ?? []), ...(current?.events ?? [])],
    [current, events],
  );
  const priceTickers = useMemo(() => {
    if (!live) return "";
    const asOf = Date.parse(book.asOf ?? "");
    const recent = Number.isFinite(asOf)
      ? asOf - IMPACT_LOOKBACK_MS
      : -Infinity;
    const candidates = selectHoldingsHeadlines(combinedEvents, holdings).filter(
      ({ article }) => Date.parse(article.publishedAt) >= recent,
    );
    // Check direct stories first and keep background market-data usage bounded.
    const impacts = candidates
      .slice(0, PRICE_TICKER_LIMIT * 2)
      .flatMap((headline) => headline.impacts);
    const tickers = [
      ...new Set([
        ...impacts
          .filter((impact) => !impact.reason)
          .map((impact) => impact.ticker),
        ...impacts
          .filter((impact) => impact.reason)
          .map((impact) => impact.ticker),
      ]),
    ].slice(0, PRICE_TICKER_LIMIT);
    return tickers.length
      ? [...new Set([...tickers, "SPY"])].sort().join(",")
      : "";
  }, [book.asOf, combinedEvents, holdings, live]);

  useEffect(() => {
    if (!priceTickers) return;
    return pollWhileVisible(async (signal) => {
      const start = new Date(
        Date.now() - IMPACT_LOOKBACK_MS - 60 * 60_000,
      ).toISOString();
      const history = await Promise.all(
        priceTickers.split(",").map(async (ticker) => {
          const params = new URLSearchParams({
            symbol: ticker,
            interval: `${IMPACT_BAR_MINUTES}m`,
            start,
            limit: "300",
            surface: "derived_charts",
          });
          try {
            const response = await fetch(`/api/market/bars?${params}`, {
              cache: "no-store",
              signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
            });
            if (!response.ok) return null;
            const data = (await response.json()) as {
              source?: string;
              bars?: NormalizedBar[];
            };
            return data.source === "provider" && Array.isArray(data.bars)
              ? ([ticker, data.bars] as const)
              : null;
          } catch {
            return null;
          }
        }),
      );
      if (!signal.aborted) {
        setPriceHistory(
          Object.fromEntries(history.filter((entry) => entry !== null)),
        );
      }
    }, NEWS_POLL_MS);
  }, [priceTickers]);

  const [openedAt] = useState(() => Date.now());
  const snapshotTime = Date.parse(asOf ?? book.asOf) || openedAt;
  const session = useMemo(
    () => researchSession(new Date(snapshotTime)),
    [snapshotTime],
  );
  const stories = useMemo(
    () =>
      selectHoldingsHeadlines(
        combinedEvents,
        holdings,
        priceHistory,
        snapshotTime,
      ).filter(
        ({ article }) =>
          Date.parse(article.publishedAt) >= Date.parse(session.since) &&
          Date.parse(article.publishedAt) <= snapshotTime,
      ),
    [combinedEvents, holdings, priceHistory, snapshotTime, session.since],
  );
  const access =
    live &&
    !book.usingFixtures &&
    !book.ownerLocked &&
    book.persistence !== "unavailable"
      ? researchAccess
      : undefined;
  const movers = useMemo(() => stockMoves(book), [book]);
  const researchOrder = useMemo(() => {
    const changes = new Map(tape.map((q) => [q.ticker, quoteChangePercent(q)]));
    for (const move of movers) changes.set(move.ticker, move.percent);
    return [...holdings].sort(
      (a, b) => Math.abs(changes.get(b) ?? 0) - Math.abs(changes.get(a) ?? 0),
    );
  }, [holdings, tape, movers]);
  const { button, status, data, busy } = useDeskResearch(
    access,
    researchOrder,
    stories,
    session.date,
  );
  const spy = tape.find((quote) => quote.ticker === "SPY");
  const change = quoteChangePercent(spy);
  const market = data?.moves.find((row) => row.ticker === "SPY");
  const context =
    market?.direct && agreesWithMove(market.direct, change)
      ? market.direct
      : null;
  const groups = holdingStories(book, holdings, tape, stories, data);
  const [filter, setFilter] = useState<CatalystFilter>("All");
  const [expanded, setExpanded] = useState(false);
  const filters = {
    All: filterStories(groups, "All"),
    Direct: filterStories(groups, "Direct"),
    Sympathy: filterStories(groups, "Sympathy"),
  };
  const selected = filters[filter];
  const covered = new Set(groups.map((group) => group.ticker));
  const reviewed = new Set(data?.moves.map((row) => row.ticker));
  const unexplained = movers.filter(
    (m) =>
      holdings.includes(m.ticker) &&
      reviewed.has(m.ticker) &&
      !covered.has(m.ticker),
  );
  const checked =
    data?.moves.filter((m) => holdings.includes(m.ticker)).length ?? 0;
  const researchHint =
    access === "admin" && !checked
      ? busy
        ? "Checking company and peer news…"
        : "Run Research moves to check company and peer news."
      : null;
  const emptyMessage =
    book.persistence === "unavailable" || book.ownerLocked
      ? "Holdings are unavailable."
      : !holdings.length
        ? "No open positions to follow."
        : live && !current && !checked
          ? "Checking for news on your holdings…"
          : (researchHint ??
            (current?.failed && !checked
              ? "Holdings news is temporarily unavailable."
              : filter !== "All" && covered.size
                ? `No ${filter.toLowerCase()} stories for these holdings.`
                : "No verified catalyst found for this session."));

  return (
    <Panel
      id="desk-intelligence"
      className="scroll-mt-20"
      title="Desk intelligence"
      actions={button}
      bodyClassName="p-0"
    >
      <div className="space-y-2 bg-[var(--ib-surface-inset)] px-3.5 py-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <button
            type="button"
            onClick={() => onSelectSymbol("SPY")}
            data-chart-symbol="SPY"
            className="inline-flex items-baseline gap-2 font-mono text-sm font-semibold tabular-nums hover:underline"
          >
            SPY{" "}
            <span className={marketToneClass(change)}>
              {change == null ? "Unavailable" : formatSignedPercent(change)}
            </span>
          </button>
          <span className="text-[11px] text-[var(--ib-text-muted)]">
            S&amp;P 500
          </span>
          <span className="ml-auto text-[10px] tabular-nums text-[var(--ib-text-muted)]">
            {book.usingFixtures ? "Demo · " : stale ? "Stale · " : ""}
            {formatMarketTime(spy?.providerTimestamp ?? asOf)}
          </span>
          {context && <SentimentScore ticker="SPY" rating={context} />}
        </div>
        <p className="text-[13px] leading-5 text-[var(--ib-text-primary)]">
          {context?.reason ?? marketContext(tape)}
        </p>
        {context && (
          <div className="space-y-1 border-l-2 border-[var(--ib-border-control)] pl-2.5">
            <a
              href={context.url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-medium leading-4 hover:underline"
            >
              {context.title}{" "}
              <ArrowUpRight aria-hidden className="inline size-3" />
            </a>
            {context.summary !== context.reason && (
              <p className="text-xs leading-[1.1rem] text-[var(--ib-text-secondary)]">
                {context.summary}
              </p>
            )}
            <p className="flex flex-wrap gap-x-1.5 text-[10px] text-[var(--ib-text-muted)]">
              <span>{sourceName(context.url)}</span>
              <Publication value={context.publishedAt} />
              <span>Reviewed {formatMarketTime(market?.checkedAt)}</span>
            </p>
          </div>
        )}
      </div>
      {status}
      <div className="flex flex-wrap items-center justify-between gap-1 border-t border-[var(--ib-border-subtle)] px-3.5 pt-2.5">
        <h3 className="text-xs font-semibold">Holding catalysts</h3>
        {!!holdings.length && (
          <span className="text-[10px] text-[var(--ib-text-muted)]">
            {checked ? `${checked} of ${holdings.length} checked · ` : ""}
            {covered.size} with news
          </span>
        )}
      </div>
      {covered.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-1.5 px-3.5 pt-2">
          <div
            className="inline-flex gap-0.5 rounded-md border border-[var(--ib-border-subtle)] bg-[var(--ib-surface-inset)] p-0.5"
            role="group"
            aria-label="Catalyst type"
          >
            {(["All", "Direct", "Sympathy"] as const).map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={filter === item}
                onClick={() => {
                  setFilter(item);
                  setExpanded(false);
                }}
                className={cn(
                  "min-h-6 rounded px-2 text-[11px] font-medium",
                  filter === item
                    ? "bg-[var(--ib-surface-3)] text-[var(--ib-text-primary)]"
                    : "text-[var(--ib-text-muted)] hover:bg-[var(--ib-surface-hover)]",
                )}
              >
                {item}{" "}
                <span className="font-mono text-[10px] tabular-nums">
                  {filters[item].length}
                </span>
              </button>
            ))}
          </div>
          {groups.some((group) =>
            group.articles.some((article) => article.rating),
          ) && (
            <span
              className="text-[10px] text-[var(--ib-text-muted)]"
              title="Holdings and articles are sorted by absolute AI sentiment. The percentage next to each ticker is its daily return."
            >
              AI sentiment · −10 bearish to +10 bullish
            </span>
          )}
        </div>
      )}
      {selected.length ? (
        <ul className="mt-2.5 terminal-scroll xl:max-h-[min(35rem,65dvh)] xl:overflow-y-auto" aria-label="Catalysts by holding">
          {selected
            .slice(0, expanded ? undefined : PREVIEW_COUNT)
            .map((group) => (
              <HoldingCatalysts
                key={group.ticker}
                group={group}
                onSelect={onSelectSymbol}
              />
            ))}
        </ul>
      ) : (
        <p
          role="status"
          className="px-3.5 pb-3 pt-2 text-xs text-[var(--ib-text-muted)]"
        >
          {emptyMessage}
        </p>
      )}
      {selected.length > PREVIEW_COUNT && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center justify-center gap-1 border-t border-[var(--ib-border-subtle)] py-2 text-[11px] hover:bg-[var(--ib-surface-hover)]"
        >
          {expanded
            ? "Show fewer"
            : `Show ${selected.length - PREVIEW_COUNT} more ${selected.length - PREVIEW_COUNT === 1 ? "holding" : "holdings"}`}
          <ChevronDown
            aria-hidden
            className={cn("size-3", expanded && "rotate-180")}
          />
        </button>
      )}
      {unexplained.length > 0 && filter === "All" && (
        <details className="border-t border-[var(--ib-border-subtle)] px-3.5 py-2 text-[11px] text-[var(--ib-text-muted)]">
          <summary className="cursor-pointer">
            No verified link · {unexplained.length}{" "}
            {unexplained.length === 1 ? "holding" : "holdings"}
          </summary>
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
            {unexplained.map((move) => (
              <button
                key={move.ticker}
                type="button"
                data-chart-symbol={move.ticker}
                onClick={() => onSelectSymbol(move.ticker)}
                className="font-mono hover:underline"
              >
                {move.ticker}{" "}
                <span className={marketToneClass(move.percent)}>
                  {formatSignedPercent(move.percent)}
                </span>
              </button>
            ))}
          </div>
        </details>
      )}
    </Panel>
  );
}
