import { THEMES, themeById } from "./themes";
import { COMPANY_SPECIFIC_TYPES, MACRO_TYPES } from "./event-classify";
import { holdingsImpact, type ImpactPriceHistory } from "./holdings-impact";
import type { IntelligenceEvent, IntelligenceHeadline, SentimentState } from "./types";

type Impact = ReturnType<typeof holdingsImpact> & { ticker: string; reason: string | null };
const ROUNDUP_TITLE = /\b(?:(?:stocks|shares|tickers|companies) (?:making|moving|to watch|on the move|with the biggest)|biggest (?:pre[- ]market |after[- ]hours )?(?:movers|gainers|losers|moves)|(?:pre[- ]market |midday |after[- ]hours |market )movers|market (?:recap|roundup|wrap|update|today|live)|wall street (?:today|roundup)|stock market (?:today|live)|\d+ (?:things to know|stocks to watch)|live updates|what moved (?:stocks|markets)|(?:weekly|daily|morning|closing) (?:market )?(?:roundup|recap)|(?:watchlist|market) round[- ]?up)\b/i;

export type HoldingsHeadline = {
  article: IntelligenceHeadline;
  subjects: string[];
  eventType: string;
  sentiment: SentimentState;
  impacts: Impact[];
};

function companySubjects(event: IntelligenceEvent): string[] {
  if (MACRO_TYPES.has(event.eventType) && !["export_control", "tariff", "trade"].includes(event.eventType)) return [];
  const entities = event.tickers.filter(({ role, confidence }) => role !== "second_order" && confidence !== "low");
  const tokens: string[] = event.representative.title.match(/[a-z0-9]+/gi) ?? [];
  const title = ` ${tokens.join(" ").toLowerCase()} `;
  const named = entities.filter(({ ticker, name }) => {
    const issuer = (name?.toLowerCase().match(/[a-z0-9]+/g) ?? [])
      .filter((word) => !["the", "inc", "corp", "corporation", "company", "plc", "ltd", "limited", "class", "common", "stock"].includes(word))
      .join(" ");
    return (ticker.length >= 2 && tokens.includes(ticker)) ||
      (issuer.length >= 3 && title.includes(` ${issuer} `));
  });
  if (named.length) return named.map(({ ticker }) => ticker);
  const primary = entities.filter(({ role }) => role === "primary");
  return COMPANY_SPECIFIC_TYPES.has(event.eventType) && primary.length === 1
    ? [primary[0].ticker]
    : [];
}

export function holdingsNewsTickers(holdings: string[]): string[] {
  const symbols = new Set(holdings);
  for (const theme of THEMES) {
    if (!theme.relatedTickers.some((ticker) => holdings.includes(ticker))) continue;
    for (const ticker of theme.relatedTickers) symbols.add(ticker);
  }
  return [...symbols].sort();
}

export function selectHoldingsHeadlines(
  events: IntelligenceEvent[],
  holdings: string[],
  history: ImpactPriceHistory = {},
  now = Date.now(),
): HoldingsHeadline[] {
  const held = new Set(holdings);
  const byArticle = new Map<string, HoldingsHeadline>();
  for (const event of events) {
    const article = event.representative;
    if (!Number.isFinite(Date.parse(article.publishedAt)) || ROUNDUP_TITLE.test(article.title)) continue;
    const direct = companySubjects(event);
    if (!direct.length || direct.length > 3) continue;
    const impacts = new Map<string, Impact>();
    const addImpact = (ticker: string, reason: string | null) => {
      impacts.set(ticker, { ticker, reason, ...holdingsImpact(event, ticker, reason !== null, history, now) });
    };
    for (const ticker of direct) {
      if (held.has(ticker)) addImpact(ticker, null);
    }
    for (const theme of THEMES) {
      const peer = direct.find((ticker) => theme.relatedTickers.includes(ticker));
      if (!peer) continue;
      for (const ticker of theme.relatedTickers) {
        if (held.has(ticker) && !impacts.has(ticker)) {
          addImpact(ticker, `${peer} peer news · ${theme.label}`);
        }
      }
    }
    for (const { ticker } of event.secondOrder) {
      if (!held.has(ticker) || impacts.has(ticker)) continue;
      const theme = event.themes.map(themeById).find((row) => row?.relatedTickers.includes(ticker));
      addImpact(ticker, theme?.label ?? "Related theme");
    }
    if (!impacts.size) continue;

    const key = article.canonicalUrl || article.url || article.id;
    for (const previous of byArticle.get(key)?.impacts ?? []) {
      const current = impacts.get(previous.ticker);
      if (!current || previous.score > current.score) impacts.set(previous.ticker, previous);
    }
    byArticle.set(key, {
      article,
      subjects: direct,
      eventType: event.eventTypeLabel,
      sentiment: event.sentiment,
      impacts: [...impacts.values()].sort(
        (a, b) => b.score - a.score || a.ticker.localeCompare(b.ticker),
      ),
    });
  }
  return [...byArticle.values()].sort(
    (a, b) => b.impacts[0].score - a.impacts[0].score || Date.parse(b.article.publishedAt) - Date.parse(a.article.publishedAt),
  );
}
