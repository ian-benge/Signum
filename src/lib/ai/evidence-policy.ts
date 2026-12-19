import type {
  FeedCoverage,
  LatencyClass,
  ProductSurface,
} from "../market-data/schemas";
import type { AiStructuredRequest } from "../providers/types";
import { permitsReviewedArchive, reviewedGrants } from "./reviewed-grants";

export type Destination =
  "openai_count" | "openai" | "openai_web" | "anthropic" | "gemini" | "gateway";
export type Application = "research_cli" | "desk" | "reports" | "heatmap";
export type EvidenceUse =
  | "local_quant"
  | "current_personal_research"
  | "personal_inference"
  | "production_inference"
  | "historical_storage"
  | "historical_replay"
  | "external_redistribution"
  | "hosted_trace";

export type SourceRights = Readonly<{
  provider: string;
  feed: FeedCoverage;
  latency: LatencyClass;
  interval: string;
  symbol: string;
  licenseScopeId: string;
  permittedSurfaces: readonly ProductSurface[];
  acknowledged: boolean;
}>;

// A grant applies to the complete projection in combination, including
// metadata, the processor's retention terms and the audience of its output.
export type ProcessingGrant = Pick<
  SourceRights,
  "provider" | "feed" | "latency" | "interval" | "licenseScopeId"
> & {
  reference: string;
  validFrom: string;
  expiresAt: string;
  revoked: boolean;
  accountFingerprint: string;
  symbols: readonly string[];
  use: Exclude<EvidenceUse, "local_quant" | "hosted_trace">;
  application: Application;
  destination: Destination | "research_store" | "external_recipient";
  processorFingerprint: string;
  projection: string;
  retention: string;
};

type Processing = Pick<
  ProcessingGrant,
  "use" | "application" | "destination" | "projection" | "retention"
> & {
  processorFingerprint?: string;
};

export function surfaceAllows(source: SourceRights, use: EvidenceUse): boolean {
  const allowed = source.permittedSurfaces;
  if (use === "local_quant") return allowed.includes("server_calculations");
  if (use === "current_personal_research")
    return (
      ["massive", "alpaca"].includes(source.provider) &&
      allowed.includes("server_calculations") &&
      process.env.NODE_ENV === "development" &&
      !process.env.VERCEL
    );
  // Storage alone never establishes the availability of a historical vintage.
  if (use === "historical_replay") return false;
  if (!source.acknowledged || !allowed.includes("server_calculations"))
    return false;
  switch (use) {
    case "personal_inference":
      return (
        allowed.includes("personal_research_input") ||
        allowed.includes("ai_analysis_input")
      );
    case "production_inference":
      return (
        allowed.includes("ai_analysis_input") &&
        ["internal_team", "redistributable"].some(
          (scope) => source.licenseScopeId === source.provider + ":" + scope,
        )
      );
    case "historical_storage":
      return allowed.includes("archived_normalized");
    case "external_redistribution":
      return (
        source.licenseScopeId === source.provider + ":redistributable" &&
        allowed.includes("email_attachment")
      );
    case "hosted_trace":
      return false;
  }
}

export function permitsProcessing(
  source: SourceRights,
  accountFingerprint: string | undefined,
  request: Processing,
): boolean {
  if (
    !accountFingerprint ||
    !request.processorFingerprint ||
    !surfaceAllows(source, request.use)
  )
    return false;
  if (
    request.use === "personal_inference" &&
    (request.application !== "research_cli" ||
      process.env.NODE_ENV !== "development" ||
      process.env.VERCEL)
  )
    return false;
  if (source.provider === "kaggle")
    return permitsReviewedArchive(source, accountFingerprint, request);
  const now = Date.now();
  return reviewedGrants().some(
    (g) =>
      g.reference.trim() !== "" &&
      g.revoked === false &&
      Date.parse(g.validFrom) <= now &&
      now < Date.parse(g.expiresAt) &&
      g.accountFingerprint === accountFingerprint &&
      g.provider === source.provider &&
      g.feed === source.feed &&
      g.latency === source.latency &&
      g.interval === source.interval &&
      g.licenseScopeId === source.licenseScopeId &&
      g.symbols.includes(source.symbol) &&
      g.use === request.use &&
      g.application === request.application &&
      g.destination === request.destination &&
      g.processorFingerprint === request.processorFingerprint &&
      g.projection === request.projection &&
      g.retention === request.retention,
  );
}

// The resolver must find *every* original dependency. An empty list,
// missing ID or restricted input cannot turn a derivative into public data.
export function dependenciesAllowed<T>(
  ids: readonly string[],
  sources: ReadonlyMap<string, T>,
  permitted: (source: T) => boolean,
): boolean {
  return (
    ids.length > 0 &&
    ids.every((id) => {
      const source = sources.get(id);
      return source !== undefined && permitted(source);
    })
  );
}

// A Desk pack or report mixes unlabelled local prose, provider evidence
// and potentially private holdings. No processor can inherit rights from a
// selected model, a user role, a mock fixture field or a previous attempt.
export type SharedEvidence =
  | "desk_pack"
  | "report"
  | "article_excerpt"
  | "holding_moves"
  | "discovery_query"
  | "issuer_search"
  | "article_search"
  | "desk_public"
  | "report_public";
const sharedDestinations: Record<SharedEvidence, readonly Destination[]> = {
  desk_pack: [],
  report: [],
  article_excerpt: [],
  holding_moves: [],
  discovery_query: ["openai_web"],
  issuer_search: ["openai_web"],
  article_search: ["openai_web"],
  desk_public: ["gateway", "anthropic", "gemini"],
  report_public: ["gateway", "anthropic", "gemini"],
};

// Only call this on the output of a server-side projection. This binds the
// exact task, prompts and schema across orchestration's per-provider copies.
// Neither a category supplied by a client nor a later prompt replacement
// carries that approval. Provider-specific model selection stays independent.
const projected = Symbol("shared projection");
const bindings = new WeakMap<object, AiStructuredRequest<unknown>>();
const tasks = {
  desk_public: [
    "session_brief",
    "move_narrative",
    "book_risk",
    "news_digest",
    "grounded_ask",
    "query_parse",
  ],
  report_public: ["causal_synthesis", "section_drafting", "editorial_pass"],
};

export function projectSharedPrompt<T>(
  request: AiStructuredRequest<T>,
): AiStructuredRequest<T> {
  const token = Object.freeze({});
  const prompt = Object.freeze({ ...request, [projected]: token });
  bindings.set(token, prompt);
  return prompt;
}

export function permitsSharedPrompt(
  evidence: SharedEvidence | undefined,
  destination: Destination | "mock",
  request?: AiStructuredRequest<unknown> & { [projected]?: object },
): boolean {
  if (destination === "mock") return true;
  if (
    !evidence ||
    !Object.hasOwn(sharedDestinations, evidence) ||
    !sharedDestinations[evidence].includes(destination)
  )
    return false;
  // Without a request this is a capability check. The HTTP search adapters
  // validate their own narrowly typed web inputs just before serialization.
  if (!request) return true;
  if (evidence !== "desk_public" && evidence !== "report_public") return false;
  const token = request[projected];
  const approved = token && bindings.get(token);
  return (
    !!approved &&
    approved.evidence === evidence &&
    tasks[evidence].includes(request.task) &&
    approved.task === request.task &&
    approved.schema === request.schema &&
    approved.systemPrompt === request.systemPrompt &&
    approved.userPrompt === request.userPrompt
  );
}
