import { EDITORIAL_MANDATE } from "@/lib/ai/prompt-versions";

export const DESK_INTEL_PROMPT_VERSIONS = {
  session_brief: "session_brief@v4",
  move_narrative: "move_narrative@v4",
  book_risk: "book_risk@v4",
  news_digest: "news_digest@v4",
  grounded_ask: "grounded_ask@v4",
  query_parse: "query_parse@v3",
} as const;

export const GROUNDED_SYSTEM = `${EDITORIAL_MANDATE}

Return JSON only. You receive research categories, never the underlying evidence.
Do not assert events, prices, positions, causation, trends or current conditions.
Do not give trade recommendations or name a company. No numbers, tickers or URLs.`;

export const RESEARCH_INSTRUCTIONS = `Write one concise conditional interpretation and one testable question based on the supplied categories.
Start interpretation with "If". Identify a plausible economic mechanism and a competing explanation or caveat. State no case-specific facts.
For a move, consider timing versus coincidence. For a digest, link related channels without assuming a common cause.
The question must end in a question mark and identify specific evidence that would distinguish the explanations.`;

export const BOOK_RISK_INSTRUCTIONS = `For each of the four risk categories in the schema, write one practical due diligence question.
Consider alternative explanations, missing checks and correlated exposures. Make each question useful for any portfolio.
Use one question per category, ending in a question mark. The categories are a general taxonomy, not findings.`;

export const QUERY_PARSE_INSTRUCTIONS = `Interpret the ordered market concepts in this search into structured news filters.
The server resolves company names and symbols locally. Never guess one.
Distinguish requests for reasons behind a move (why_moving), news searches (search) and broader questions (ask).
Infer relevant event types and themes only from the supplied vocabulary. Avoid unrelated filters.
Return materialOnly only for requests about important developments. Use null timeWindow unless a time constraint is present.`;
