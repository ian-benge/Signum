import { createHash } from "node:crypto";
import type { SessionUser } from "@/lib/auth/session";
import type { Env } from "@/lib/env";
import { getEnv } from "@/lib/env";
import {
  newsDigestRequestIdentity,
  normalizeNewsDigestRequest,
  type NewsDigestRequest,
} from "@/lib/intelligence/news-digest-request";
import { parseTimeWindow } from "@/lib/intelligence/search-parse";
import { searchIntelligence } from "@/lib/intelligence/service";
import { inferUsEquitySession } from "@/lib/market-data/us-session";
import { cachedOrGenerate, type BriefOwner } from "./brief-cache";
import {
  generateAskAnswer,
  generateBookRisk,
  generateMoveNarrative,
  generateNewsDigest,
  generateQueryInterpret,
  generateSessionBrief,
  type GenerateOptions,
} from "./generate";
import { loadDeskPack } from "./context";
import { hasAnyAiCredentials, deskIntelEnabled } from "./models";
import {
  AskAnswerSchema,
  BookRiskSchema,
  MoveNarrativeSchema,
  NewsDigestSchema,
  SessionBriefSchema,
} from "./schemas";
import { sanitizeQuestion } from "./sanitize";
import { mergeInterpretedQuery, queryLooksNatural } from "./query-interpret";
import type {
  AskAnswer,
  BookRisk,
  DeskIntelEnvelope,
  DeskIntelWarning,
  EvidencePack,
  MoveNarrative,
  NewsDigest,
  SessionBrief,
} from "./types";

export { resetDeskIntelMemory } from "./brief-cache";

export async function getSessionBrief(
  user: SessionUser,
  options: GenerateOptions & { ingest?: boolean } = {},
): Promise<DeskIntelEnvelope<SessionBrief>> {
  const env = options.env ?? getEnv();
  const pack =
    options.pack ?? (await loadDeskPack(user, { ingest: options.ingest }, env));
  return sessionFromPack(user, pack, options);
}

function sessionFromPack(
  user: BriefOwner,
  pack: EvidencePack,
  options: GenerateOptions,
) {
  return cachedOrGenerate({
    user,
    kind: "session_brief",
    subject: "session",
    pack,
    schema: SessionBriefSchema,
    options,
    generate: () => generateSessionBrief(pack),
  });
}

export async function getMoveNarrative(
  user: SessionUser,
  ticker: string,
  options: GenerateOptions = {},
): Promise<DeskIntelEnvelope<MoveNarrative>> {
  const env = options.env ?? getEnv();
  const subject = ticker.toUpperCase();
  const pack =
    options.pack ??
    (await loadDeskPack(user, { priorityTickers: [subject] }, env));
  return cachedOrGenerate({
    user,
    kind: "move_narrative",
    subject,
    pack,
    schema: MoveNarrativeSchema,
    options,
    generate: () => generateMoveNarrative(pack, subject, options),
  });
}

export async function getMoveNarratives(
  user: SessionUser,
  tickers: string[],
  options: GenerateOptions = {},
): Promise<DeskIntelEnvelope<MoveNarrative>[]> {
  const env = options.env ?? getEnv();
  const unique = [
    ...new Set(tickers.map((ticker) => ticker.toUpperCase())),
  ].slice(0, 8);
  const pack =
    options.pack ??
    (await loadDeskPack(user, { priorityTickers: unique }, env));
  return Promise.all(
    unique.map((ticker) =>
      getMoveNarrative(user, ticker, { ...options, pack }),
    ),
  );
}

export async function getBookRisk(
  user: SessionUser,
  options: GenerateOptions = {},
): Promise<DeskIntelEnvelope<BookRisk>> {
  const env = options.env ?? getEnv();
  const pack =
    options.pack ?? (await loadDeskPack(user, { includePositions: true }, env));
  return bookFromPack(user, pack, options);
}

function bookFromPack(
  user: BriefOwner,
  pack: EvidencePack,
  options: GenerateOptions,
) {
  return cachedOrGenerate({
    user,
    kind: "book_risk",
    subject: "book",
    pack,
    schema: BookRiskSchema,
    options,
    generate: () => generateBookRisk(pack, options),
  });
}

export function getScheduledDeskIntel(
  firmId: string,
  pack: EvidencePack,
  env: Env,
) {
  const owner = { firmId, id: null };
  return Promise.all([
    sessionFromPack(owner, pack, { env }),
    bookFromPack(owner, pack, { env }),
  ]);
}

export async function getNewsDigest(
  user: SessionUser,
  request: NewsDigestRequest,
  options: GenerateOptions = {},
): Promise<DeskIntelEnvelope<NewsDigest>> {
  const env = options.env ?? getEnv();
  const session = inferUsEquitySession();
  const filters = normalizeNewsDigestRequest(request);
  const range = filters.window ? parseTimeWindow(filters.window) : null;
  const subject = (
    filters.query ||
    filters.tickers.join(",") ||
    filters.themes.join(",") ||
    filters.eventTypes.join(",") ||
    (filters.materialOnly ? "material" : filters.window || "digest")
  ).slice(0, 80);
  const search = await searchIntelligence(
    env,
    filters.query,
    {
      query: filters.query,
      tickers: filters.tickers.length ? filters.tickers : undefined,
      eventTypes: filters.eventTypes.length ? filters.eventTypes : undefined,
      themes: filters.themes.length ? filters.themes : undefined,
      materialOnly: filters.materialOnly,
      since: range?.start,
      until: range?.end,
      limit: 24,
    },
    {
      quotes: undefined,
      session,
      ingest: false,
    },
  );
  const rawPack = await loadDeskPack(user, { events: search.events }, env);
  const relevantTickers = new Set([
    ...filters.tickers,
    ...rawPack.events.flatMap((event) => event.tickers),
  ]);
  const moves = rawPack.moves.filter((move) =>
    relevantTickers.has(move.ticker),
  );
  const pack = {
    ...rawPack,
    moves,
    attributionByTicker: Object.fromEntries(
      Object.entries(rawPack.attributionByTicker).filter(([ticker]) =>
        relevantTickers.has(ticker),
      ),
    ),
    identity: {
      evidence: rawPack.identity,
      digestRequest: newsDigestRequestIdentity(filters),
    },
  };
  return cachedOrGenerate({
    user,
    kind: "news_digest",
    subject,
    pack,
    schema: NewsDigestSchema,
    options,
    generate: () => generateNewsDigest(pack, { ...options, subject }),
  });
}

export async function askDesk(
  user: SessionUser,
  question: string,
  options: GenerateOptions = {},
): Promise<DeskIntelEnvelope<AskAnswer>> {
  const env = options.env ?? getEnv();
  const pack = options.pack ?? (await loadDeskPack(user, {}, env));
  const clean = sanitizeQuestion(question);
  const subject = createHash("sha256")
    .update(clean.toLowerCase())
    .digest("hex")
    .slice(0, 16);
  return cachedOrGenerate({
    user,
    kind: "grounded_ask",
    subject,
    pack,
    schema: AskAnswerSchema,
    options,
    generate: () => generateAskAnswer(pack, clean, options),
  });
}

export async function interpretNewsQuery(
  user: SessionUser,
  query: string,
  env: Env = getEnv(),
  warnings: DeskIntelWarning[] = [],
) {
  if (process.env.NODE_ENV === "test") return null;
  if (!queryLooksNatural(query)) return null;
  if (!deskIntelEnabled(env) || !hasAnyAiCredentials(env)) return null;
  const pack = await loadDeskPack(user, {}, env);
  const interpreted = await generateQueryInterpret(
    pack,
    query,
    { env },
    warnings,
  );
  if (!interpreted) return null;
  interpreted.tickers = interpreted.tickers.filter((ticker) =>
    pack.allowedTickers.includes(ticker.toUpperCase()),
  );
  return mergeInterpretedQuery(query, interpreted, new Date());
}

export function rulesOnlyFromRequest(request: Request): boolean {
  return new URL(request.url).searchParams.get("rules") === "1";
}
