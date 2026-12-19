import { classifyHeadline, MACRO_TYPES } from "./event-classify";
import type { EventType, IntelligenceEvent, IntelligenceHeadline } from "./types";

export const MATERIAL_NEWS_CATEGORIES = [
  { id: "news", label: "Hide SEC filings" },
  { id: "all", label: "All stories" },
  { id: "earnings", label: "Earnings & guidance" },
  { id: "company", label: "Company news" },
  { id: "deals", label: "Deals & financing" },
  { id: "analyst", label: "Analyst ratings" },
  { id: "macro", label: "Economy & markets" },
  { id: "policy", label: "Policy & legal" },
  { id: "sec", label: "SEC filings only" },
  { id: "other", label: "Other news" },
] as const;

export type MaterialNewsCategory = (typeof MATERIAL_NEWS_CATEGORIES)[number]["id"];
type Topic = Exclude<MaterialNewsCategory, "news" | "all" | "sec">;

const TOPICS: Partial<Record<EventType, Topic>> = {
  earnings: "earnings",
  guidance: "earnings",
  ma: "deals",
  financing: "deals",
  offering: "deals",
  buyback: "deals",
  dividend: "deals",
  analyst: "analyst",
  regulatory: "policy",
  litigation: "policy",
  investigation: "policy",
  trade: "policy",
  tariff: "policy",
  export_control: "policy",
  other: "other",
};

function topicFor(type: EventType): Topic {
  return TOPICS[type] ?? (MACRO_TYPES.has(type) ? "macro" : "company");
}

function isSecFiling(source: IntelligenceHeadline): boolean {
  if (source.providerName.toLowerCase() === "edgar") return true;
  if (source.sourceClass === "primary" && /^(?:demo |sec )?edgar$/i.test(source.publisher ?? "")) return true;
  // SEC press releases and articles that merely mention a filing are still news.
  const archive = /^https?:\/\/(?:[\w-]+\.)*sec\.gov\/archives\//i;
  return archive.test(source.url) || archive.test(source.canonicalUrl ?? "");
}

function filterEventSources(event: IntelligenceEvent, filingsOnly: boolean): IntelligenceEvent | null {
  const sources = event.sources.filter((source) => isSecFiling(source) === filingsOnly);
  const representative = isSecFiling(event.representative) === filingsOnly
    ? event.representative
    : sources[0];
  if (!representative) return null;
  if (representative === event.representative && sources.length === event.sources.length) return event;

  const changed = representative !== event.representative;
  const classification = changed ? classifyHeadline(representative.title, representative.summary) : null;
  return {
    ...event,
    title: representative.title,
    summary: representative.summary,
    publishedAt: representative.publishedAt,
    eventType: classification?.eventType ?? event.eventType,
    eventTypeLabel: classification?.eventTypeLabel ?? event.eventTypeLabel,
    sentiment: classification?.sentiment ?? event.sentiment,
    sentimentNote: changed ? classification?.sentimentNote ?? null : event.sentimentNote,
    coverageNotes: changed ? null : event.coverageNotes,
    representative,
    sources,
    memberCount: sources.length,
  };
}

export function filterMaterialNewsCategory(events: IntelligenceEvent[], category: MaterialNewsCategory): IntelligenceEvent[] {
  if (category === "all") return events;
  const filingsOnly = category === "sec";
  return events.flatMap((event) => {
    const filtered = filterEventSources(event, filingsOnly);
    if (!filtered) return [];
    return filingsOnly || category === "news" || topicFor(filtered.eventType) === category ? [filtered] : [];
  });
}
