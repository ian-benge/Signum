import { createHash } from "node:crypto";
import type { z } from "zod";
import { projectSharedPrompt } from "@/lib/ai/evidence-policy";
import { AiDispatchError, AiOrchestration } from "@/lib/ai/orchestration";
import { getEnv, type Env } from "@/lib/env";
import { fixturesEnabled } from "@/lib/api/http";
import { parseNewsQuery } from "@/lib/intelligence/search-parse";
import { THEMES } from "@/lib/intelligence/themes";
import { EVENT_TYPES } from "@/lib/intelligence/types";
import { evidenceHash } from "./evidence";
import { groundQueryInterpret } from "./grounding";
import {
  compileAskAnswer,
  compileBookRisk,
  compileMoveNarrative,
  compileNewsDigest,
  compileSessionBrief,
} from "./compile";
import {
  deskIntelEnabled,
  fastGatewayModel,
  gatewayConfigured,
  hasAnyAiCredentials,
  strongGatewayModel,
} from "./models";
import {
  BOOK_RISK_INSTRUCTIONS,
  DESK_INTEL_PROMPT_VERSIONS,
  GROUNDED_SYSTEM,
  RESEARCH_INSTRUCTIONS,
  QUERY_PARSE_INSTRUCTIONS,
} from "./prompts";
import {
  eventConcepts,
  queryConcepts,
  ResearchNoteSchema,
  RiskQuestionsSchema,
  SearchIntentSchema,
} from "./editorial";
import { sanitizeQuestion, looksLikeInjection } from "./sanitize";
import type {
  AskAnswer,
  BookRisk,
  DeskIntelEnvelope,
  DeskIntelKind,
  DeskIntelWarning,
  EvidencePack,
  GenerationMethod,
  MoveNarrative,
  NewsDigest,
  QueryInterpret,
  SessionBrief,
} from "./types";

export type GenerateOptions = {
  env?: Env;
  orchestration?: AiOrchestration;
  forceModel?: boolean;
  forceRefresh?: boolean;
  /** Compile only — paint immediately. Do not call the model. */
  rulesOnly?: boolean;
  pack?: EvidencePack;
  subject?: string;
};

function modelUsage(modeled: { inputTokens?: number; outputTokens?: number }) {
  return {
    inputTokens: modeled.inputTokens ?? null,
    outputTokens: modeled.outputTokens ?? null,
  };
}

function digestSubject(options: GenerateOptions): string {
  const subject = options.subject?.trim();
  return subject ? subject.slice(0, 80) : "digest";
}

const FAST_TASKS = new Set<DeskIntelKind>([
  "move_narrative",
  "news_digest",
  "query_parse",
]);

/** Skip overlay retries after a total provider failure (dashboard polls). */
const OVERLAY_COOLDOWN_MS = 45_000;
let overlayCooldownUntil = 0;

export function resetOverlayCooldown() {
  overlayCooldownUntil = 0;
}

function overlayCoolingDown(): boolean {
  return Date.now() < overlayCooldownUntil;
}

function markOverlayFailed() {
  overlayCooldownUntil = Date.now() + OVERLAY_COOLDOWN_MS;
}

function markOverlayOk() {
  overlayCooldownUntil = 0;
}

function shouldCallModel(env: Env, options: GenerateOptions): boolean {
  if (options.rulesOnly) return false;
  if (!deskIntelEnabled(env)) return false;
  if (options.forceModel) return true;
  if (env.NODE_ENV === "test") return false;
  if (fixturesEnabled() && !env.DESK_INTEL_IN_FIXTURES) return false;
  if (overlayCoolingDown()) return false;
  return hasAnyAiCredentials(env);
}

type ModelKind = Exclude<DeskIntelKind, "session_brief">;

function envelope<T>(input: {
  kind: DeskIntelKind;
  subject: string;
  method: GenerationMethod;
  model: string | null;
  providerName: string | null;
  promptVersion: string;
  pack: EvidencePack;
  cached?: boolean;
  warnings: DeskIntelWarning[];
  data: T;
  inputTokens?: number | null;
  outputTokens?: number | null;
}): DeskIntelEnvelope<T> {
  return {
    kind: input.kind,
    subject: input.subject,
    method: input.method,
    model: input.model,
    providerName: input.providerName,
    promptVersion: input.promptVersion,
    evidenceHash: evidenceHash(input.pack.identity),
    generatedAt: new Date().toISOString(),
    cached: input.cached ?? false,
    warnings: input.warnings,
    sources: input.pack.sources,
    data: input.data,
    inputTokens: input.inputTokens ?? null,
    outputTokens: input.outputTokens ?? null,
  };
}

const failureMessages = {
  processing_restriction:
    "External processing is restricted. Showing deterministic analysis.",
  provider_failure:
    "The AI provider is unavailable. Showing deterministic analysis.",
  model_failure:
    "The model response failed validation. Showing deterministic analysis.",
};

type Projection<T> = {
  schema: z.ZodType<T>;
  instructions: string;
  concepts: object;
  fixture: T;
};

async function runModel<T>(
  kind: ModelKind,
  options: GenerateOptions,
  projection: Projection<T>,
  warnings: DeskIntelWarning[],
) {
  const env = options.env ?? getEnv();
  const orch =
    options.orchestration ??
    new AiOrchestration({
      env,
      useMock: env.NODE_ENV === "test",
      timeoutMs: 15_000,
      maxAttemptsPerProvider: 1,
    });
  if (!orch.canProcess(kind, "desk_public")) {
    warnings.push({
      code: "processing_restriction",
      message: failureMessages.processing_restriction,
    });
    return null;
  }
  const model = gatewayConfigured(env)
    ? FAST_TASKS.has(kind)
      ? fastGatewayModel(env)
      : strongGatewayModel(env)
    : undefined;
  try {
    const result = await orch.generateStructured(
      projectSharedPrompt({
        task: kind,
        evidence: "desk_public",
        systemPrompt: GROUNDED_SYSTEM,
        userPrompt: [
          projection.instructions,
          JSON.stringify(projection.concepts),
        ].join("\n"),
        schema: projection.schema,
        promptVersion: DESK_INTEL_PROMPT_VERSIONS[kind],
        temperature: 0.1,
        maxTokens: 1200,
        model,
        fixture: projection.fixture,
      }),
    );
    const usage = result.usageEvents.find((event) => event.ok);
    markOverlayOk();
    return {
      data: result.data,
      model: result.model,
      providerName: result.providerName,
      inputTokens: usage?.inputTokens,
      outputTokens: usage?.outputTokens,
    };
  } catch (error) {
    const code =
      error instanceof AiDispatchError ? error.reason : "provider_failure";
    if (code === "provider_failure") markOverlayFailed();
    warnings.push({ code, message: failureMessages[code] });
    return null;
  }
}

export async function generateSessionBrief(
  pack: EvidencePack,
): Promise<DeskIntelEnvelope<SessionBrief>> {
  return envelope({
    kind: "session_brief",
    subject: "session",
    method: "rules",
    model: null,
    providerName: null,
    promptVersion: DESK_INTEL_PROMPT_VERSIONS.session_brief,
    pack,
    warnings: [],
    data: compileSessionBrief(pack),
  });
}

// All factual fields are compiled locally. A remote note may add a conditional
// explanation or a question, but cannot change a citation, metric or rating.
async function annotate<T, U>(
  kind: Exclude<ModelKind, "query_parse">,
  subject: string,
  pack: EvidencePack,
  options: GenerateOptions,
  rules: T,
  projection: Projection<U>,
  apply: (note: U) => T,
  skip?: DeskIntelWarning,
): Promise<DeskIntelEnvelope<T>> {
  const warnings: DeskIntelWarning[] = [];
  const enabled = shouldCallModel(options.env ?? getEnv(), options);
  if (skip && (enabled || skip.code === "prompt_injection_blocked"))
    warnings.push(skip);
  const result =
    enabled && !skip
      ? await runModel(kind, options, projection, warnings)
      : null;
  return envelope({
    kind,
    subject,
    method: result ? "model" : "rules",
    model: result?.model ?? null,
    providerName: result?.providerName ?? null,
    promptVersion: DESK_INTEL_PROMPT_VERSIONS[kind],
    pack,
    warnings,
    data: result ? apply(result.data) : rules,
    ...modelUsage(result ?? {}),
  });
}

function researchNote(
  task: "move" | "digest" | "question",
  pack: EvidencePack,
  ids: string[],
  query?: string,
) {
  return {
    schema: ResearchNoteSchema,
    instructions: RESEARCH_INSTRUCTIONS,
    concepts: {
      task,
      ...eventConcepts(pack, ids),
      ...(query ? { intent: queryConcepts(query) } : {}),
    },
    fixture: {
      interpretation:
        "If the timing lines up, broad market conditions could still explain the reaction.",
      question: "Did peers react before the announcement?",
    },
  };
}

const insufficient = {
  code: "insufficient_evidence",
  message: "Insufficient evidence for an additional interpretation.",
};

export async function generateMoveNarrative(
  pack: EvidencePack,
  ticker: string,
  options: GenerateOptions = {},
): Promise<DeskIntelEnvelope<MoveNarrative>> {
  const symbol = ticker.toUpperCase();
  const rules = compileMoveNarrative(pack, symbol);
  return annotate(
    "move_narrative",
    symbol,
    pack,
    options,
    rules,
    researchNote("move", pack, rules.sourceIds),
    (note) => ({
      ...rules,
      whyItMatters: [
        rules.whyItMatters,
        "Research angle — " + note.interpretation,
      ]
        .filter(Boolean)
        .join(" "),
      caveats: [...rules.caveats, note.question],
    }),
    rules.attribution === "unknown"
      ? {
          code: "unknown_not_narrated",
          message: "Insufficient evidence to explain this move.",
        }
      : !rules.sourceIds.length
        ? insufficient
        : undefined,
  );
}

export async function generateBookRisk(
  pack: EvidencePack,
  options: GenerateOptions = {},
): Promise<DeskIntelEnvelope<BookRisk>> {
  const rules = compileBookRisk(pack);
  return annotate(
    "book_risk",
    "book",
    pack,
    options,
    rules,
    {
      schema: RiskQuestionsSchema,
      instructions: BOOK_RISK_INSTRUCTIONS,
      // The same general brief for every book. No category selection or counts.
      concepts: { task: "risk review" },
      fixture: {
        unexplained_move: "Did related instruments also react?",
        catalyst: "Does the original source confirm the timing?",
        concentration: "Which exposures share the same economic driver?",
        gap: "What evidence would resolve the missing coverage?",
      },
    },
    (questions) => ({
      ...rules,
      commentary: [...new Set(rules.items.map((item) => questions[item.kind]))],
    }),
    !pack.inBookTickers.length || !rules.items.length
      ? insufficient
      : undefined,
  );
}

export async function generateNewsDigest(
  pack: EvidencePack,
  options: GenerateOptions = {},
): Promise<DeskIntelEnvelope<NewsDigest>> {
  const rules = compileNewsDigest(pack);
  const ids = rules.bullets.flatMap((bullet) => bullet.sourceIds);
  return annotate(
    "news_digest",
    digestSubject(options),
    pack,
    options,
    rules,
    researchNote("digest", pack, ids),
    (note) => ({
      ...rules,
      unresolvedQuestions: [
        ...rules.unresolvedQuestions,
        "Research angle — " + note.interpretation,
        note.question,
      ],
    }),
    ids.length ? undefined : insufficient,
  );
}

export async function generateAskAnswer(
  pack: EvidencePack,
  question: string,
  options: GenerateOptions = {},
): Promise<DeskIntelEnvelope<AskAnswer>> {
  const clean = sanitizeQuestion(question);
  const rules = compileAskAnswer(pack, clean);
  const subject = createHash("sha256")
    .update(clean.toLowerCase())
    .digest("hex")
    .slice(0, 16);
  return annotate(
    "grounded_ask",
    subject,
    pack,
    options,
    rules,
    researchNote("question", pack, rules.sourceIds, clean),
    (note) => ({
      ...rules,
      answer: rules.answer + " Research angle — " + note.interpretation,
      nature: "inference",
      followUps: [note.question, ...rules.followUps],
    }),
    looksLikeInjection(clean)
      ? {
          code: "prompt_injection_blocked",
          message: "Instruction-like input was kept local.",
        }
      : rules.nature === "insufficient_evidence"
        ? insufficient
        : undefined,
  );
}

export async function generateQueryInterpret(
  pack: EvidencePack,
  query: string,
  options: GenerateOptions = {},
  warnings: DeskIntelWarning[] = [],
): Promise<QueryInterpret | null> {
  if (looksLikeInjection(query)) {
    warnings.push({
      code: "prompt_injection_blocked",
      message: "Instruction-like input was kept local.",
    });
    return null;
  }
  if (!shouldCallModel(options.env ?? getEnv(), options)) return null;
  const concepts = queryConcepts(query);
  if (
    !concepts.words.length &&
    !concepts.themes.length &&
    !concepts.eventTypes.length
  )
    return null;
  const result = await runModel(
    "query_parse",
    options,
    {
      schema: SearchIntentSchema,
      instructions: QUERY_PARSE_INSTRUCTIONS,
      concepts: {
        query: concepts,
        eventTypes: EVENT_TYPES,
        themes: THEMES.map((theme) => theme.id),
      },
      fixture: {
        intent: "search",
        eventTypes: [],
        themes: [],
        materialOnly: false,
        timeWindow: null,
      },
    },
    warnings,
  );
  if (!result) return null;
  const parsed = parseNewsQuery(query);
  return groundQueryInterpret(
    {
      ...result.data,
      tickers: parsed.tickers,
      whyTicker:
        parsed.whyTicker ??
        (result.data.intent === "why_moving" && parsed.tickers.length === 1
          ? parsed.tickers[0]
          : null),
      textTerms: parsed.textTerms,
    },
    pack,
  );
}
