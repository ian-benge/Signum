import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { assertLocalExecution } from "./execution";
import { isOpenAIProvider } from "./openai";
import { calibrationRequest, scoreCalibration } from "./calibration";
import { exampleRun, exampleSnapshot, followUpArticle } from "./fixture";
import {
  ask,
  comparisonLimits,
  technicalLimits,
  Deadline,
  initialBudget,
  Limits,
  timed,
  type Budget,
} from "./budget";
import {
  claimIssue,
  factsFor,
  marketFacts,
  marketResponse,
  technicalResponse,
  technicalSynthesis,
  eodResponse,
  eodSynthesis,
  responses,
  separateFacts,
  type Abstention,
  type Assessment,
  type Proposal,
} from "./claims";
import {
  mockProvider,
  modelIds,
  modelRequest,
  type Agent,
  type ModelId,
  type ModelProvider,
  type ModelRequest,
} from "./model";
import type { Research } from "./state";
import { authorizedMeasurements, boundProcessor, marketBars, technicalCapture } from "./market";
import { massiveTechnicalProjection } from "./market-policy";
import { archiveLicense } from "./equity-archive";
import {
  remainingTools,
  technicalTools,
  technicalView,
  validReads,
  type TechnicalRun,
} from "./technical";
import { verifyMarketQuant } from "./market-verification";
import { schemaIssue, type ValidationIssue } from "./validation";
import {
  readTool,
  fixtureSupplements,
  ToolInput,
  toolNames,
  type Supplement,
  type ToolName,
  type ToolReaders,
} from "./tools";

export interface ResearchOptions {
  provider?: ModelProvider;
  models?: Partial<Record<Agent, ModelId>>;
  allow?: Partial<Record<Agent, readonly ToolName[]>>;
  limits?: Partial<Limits>;
  comparison?: boolean;
  technical?: TechnicalRun["context"];
  onDiagnostic?: (event: ValidationIssue & { agent: Agent }) => void;
}
export interface AgentRun {
  budget: Budget;
  pending?: ToolName;
  lookup?: ToolName;
  supplements: Supplement[];
  assessment?: Assessment;
  technical?: TechnicalRun;
  technicalAssessment?: Assessment;
  technicalCompletedAt?: string;
  synthesisCompletedAt?: string;
  result?: Proposal | Abstention;
  failure?: string;
  rejected?: boolean;
}
const call = z.strictObject({
  call: z.strictObject({ name: z.string(), arguments: z.unknown() }),
});

// Only the harness can issue a request. Copies and arbitrary direct calls
// cannot skip the projection. Check the same capability at both HTTP edges.
const requests = new WeakMap<ModelRequest, (fingerprint: string) => boolean>();
export function assertResearchRequest(request: ModelRequest, fingerprint: string) {
  if (!requests.get(request)?.(fingerprint)) throw new Error("Unapproved research request");
}

// A fixed, single-call evaluation uses the ordinary spend ceiling and the
// same guarded count/generate transport. No caller-supplied fixture or prompt.
export async function evaluateTechnicalReasoning(provider: ModelProvider) {
  const approved = () => {
    assertLocalExecution(true);
    return process.env.NODE_ENV === "development" && isOpenAIProvider(provider);
  };
  if (!approved()) throw new Error("Evaluation requires the development research adapter");
  const request = calibrationRequest();
  Object.freeze(request.tools);
  Object.freeze(request);
  requests.set(request, approved);
  const limits = Limits.parse({
    maxRetries: 0,
    maxModelCalls: 1,
    maxToolCalls: 0,
    maxOutputTokens: request.maxTokens,
    timeoutMs: 45000,
  });
  const budget = initialBudget(limits);
  try {
    const outcome = await ask(provider, request, budget, limits);
    return {
      evaluation: "fictional-calibration@v1",
      score: "data" in outcome ? scoreCalibration(outcome.data) : null,
      attempts: budget.attempts,
      estimatedUsd: budget.estimatedNanoUsd / 1e9,
      reservedUsd: budget.reservedNanoUsd / 1e9,
    };
  } finally {
    requests.delete(request);
  }
}

// External fixture runs accept only the built-in scenario and fixed readers.
// Caller-defined snapshots remain useful for local simulations.
const fixedRun = structuredClone(exampleRun);
const fixedSnapshot = structuredClone(exampleSnapshot);
const fixedArticle = structuredClone(followUpArticle);
function fixtureApproved(state: Research, agent: AgentRun) {
  const name = agent.lookup;
  if (name && !toolNames.safeParse(name).success) return false;
  const expected = fixtureSupplements(name);
  if (!isDeepStrictEqual(expected, agent.supplements)) return false;
  const { previousClose, latest, article } = state.snapshot;
  return (
    state.symbol === fixedRun.symbol &&
    state.cutoff === fixedRun.cutoff &&
    isDeepStrictEqual(previousClose, fixedSnapshot.previousClose) &&
    isDeepStrictEqual(latest, fixedSnapshot.latest) &&
    (article === null || isDeepStrictEqual(article, fixedSnapshot.article)) &&
    state.followUpFindings.every((row) => isDeepStrictEqual(row, fixedArticle))
  );
}

export function createHarness(options: ResearchOptions, readers?: ToolReaders) {
  const provider = options.provider ?? mockProvider();
  // Only an inspected Catalyst or Technical assessment from this harness can be forwarded.
  const assessments = new WeakMap<Assessment, string>();
  const development = process.env.NODE_ENV === "development";
  const comparison = development && options.comparison && process.env.SIGNUM_RESEARCH_LIVE === "1";
  const context = options.technical && z.enum(["light", "rich"]).parse(options.technical);
  if (context && (readers || (provider.name !== "mock" && !comparison)))
    throw new Error("Technical inference requires local development");
  const limits = (context ? technicalLimits : comparison ? comparisonLimits : Limits).parse(
    options.limits ?? {},
  );
  // Leave a turn each for the assessment and synthesis, even when a caller
  // configures fewer model turns than the requested number of views.
  const maxReads = context
    ? Math.min(limits.maxToolCalls, limits.maxModelCalls - 2, limits.maxIterations - 2)
    : limits.maxToolCalls;
  const report = development ? options.onDiagnostic : undefined;
  const models = {
    technical: modelIds.parse(options.models?.technical ?? "gpt-6.3-astra"),
    catalyst: modelIds.parse(options.models?.catalyst ?? "gpt-6-luna"),
    synthesis: modelIds.parse(options.models?.synthesis ?? "gpt-6-luna"),
  };
  const allow = {
    catalyst: z.array(toolNames).parse(options.allow?.catalyst ?? toolNames.options),
    synthesis: z.array(toolNames).parse(options.allow?.synthesis ?? toolNames.options),
  };

  function start(): AgentRun {
    return {
      budget: initialBudget(limits),
      supplements: [],
      ...(context && { technical: { context, reads: [] } }),
    };
  }

  function available(state: Research, task: Agent): ToolName[] {
    if (!readers || state.snapshot.market || task === "technical") return [];
    return state.researchAttempts < Math.min(limits.maxToolCalls, state.maxResearchAttempts)
      ? [...allow[task]]
      : [];
  }

  function researchTools(state: Research) {
    const run = state.agent?.technical;
    const market = state.snapshot.market;
    if (
      !run ||
      !market ||
      !context ||
      !technicalCapture(market) ||
      !verifyMarketQuant(state) ||
      state.agent?.technicalAssessment ||
      run.reads.length !== state.researchAttempts ||
      run.reads.length >= Math.min(state.maxResearchAttempts, maxReads) ||
      state.agent!.budget.modelCalls + 2 > limits.maxModelCalls ||
      state.agent!.budget.iterations + 2 > limits.maxIterations ||
      Date.now() >= state.agent!.budget.deadline
    )
      return [];
    const allowed = authorizedMeasurements(market, state.quant.measurements ?? []);
    return validReads(allowed, run) ? remainingTools(allowed, run) : [];
  }

  function investigate(state: Research) {
    const agent = structuredClone(state.agent!);
    const run = agent.technical;
    const name = run?.pending;
    if (!run || !name || !researchTools(state).includes(name))
      return { agent: { ...agent, failure: "unauthorized_tool" } };
    delete run.pending;
    run.reads.push(name);
    return { agent, researchAttempts: run.reads.length };
  }

  async function consult(state: Research, task: Agent) {
    const agent = structuredClone(state.agent!);
    // Check identity before calling any provider method, even maySend.
    if (provider.name !== "mock" && !isOpenAIProvider(provider))
      return { agent: { ...agent, failure: "permission_denied" } };
    // A Synthesis lookup crosses another graph turn. Preserve the trusted
    // association only when the prior assessment is still byte-for-byte intact.
    if (
      agent.assessment &&
      state.agent?.assessment &&
      assessments.get(state.agent.assessment) === JSON.stringify(agent.assessment)
    ) {
      assessments.set(agent.assessment, JSON.stringify(agent.assessment));
    }
    const { market, previousClose, latest, article } = state.snapshot;
    const run = agent.technical;
    const prior = state.agent?.technicalAssessment;
    if (
      context &&
      (!run ||
        run.context !== context ||
        !market ||
        !technicalCapture(market) ||
        (market.eligibility === "current_only" &&
          (context !== "rich" || models[task] !== "gpt-6.3-astra")) ||
        run.pending ||
        state.researchAttempts !== run.reads.length ||
        run.reads.length > maxReads ||
        task !== (prior ? "synthesis" : "technical") ||
        (prior && assessments.get(prior) !== JSON.stringify(agent.technicalAssessment)))
    )
      return { agent: { ...agent, failure: "ineligible_market_input" } };
    if (!context && (run || prior || task === "technical" || technicalCapture(market)))
      return { agent: { ...agent, failure: "permission_denied" } };
    if (
      market &&
      (!market.aiAllowed ||
        task === "catalyst" ||
        agent.assessment ||
        agent.lookup ||
        agent.supplements.length ||
        !verifyMarketQuant(state))
    )
      return { agent: { ...agent, failure: "ineligible_market_input" } };
    const tools = task === "technical" ? researchTools(state) : available(state, task);
    // Facts, metadata and timeline must describe exactly the same projection.
    // The local verifier still checks all measurements, even those withheld.
    const allowed = market ? authorizedMeasurements(market, state.quant.measurements ?? []) : [];
    if (run && !validReads(allowed, run))
      return { agent: { ...agent, failure: "invalid_tool_evidence" } };
    const measurements = run ? technicalView(allowed, run) : allowed;
    if (market && !measurements.length)
      return { agent: { ...agent, failure: "ineligible_market_input" } };
    const facts = market ? marketFacts(measurements) : factsFor(state, agent.supplements);
    const ids = new Set(facts.flatMap((fact) => fact.evidenceIds));
    const evidence = [
      previousClose,
      latest,
      article,
      ...state.followUpFindings,
      ...agent.supplements,
    ];
    const receipts = new Map(market && marketBars(market).map((bar) => [bar.id, bar.receivedAt]));
    const request = modelRequest(task, models[task], limits.maxOutputTokens, tools, {
      symbol: state.symbol,
      cutoff: state.cutoff,
      ...separateFacts(facts),
      ...(run &&
        market && {
          technical: {
            context: run.context,
            investigations: [...run.reads],
            tentativeAssessment: agent.technicalAssessment ?? null,
            source:
              market.eligibility === "historical_sample"
                ? archiveLicense.reference
                : massiveTechnicalProjection,
            sampleEnd: market.issuer.daily.at(-1)!.endAt,
            adjustment: market.issuer.daily.at(-1)!.adjustment,
            interval: "1d" as const,
          },
        }),
      ...(market && {
        market: {
          session: market.session,
          catalyst: "unavailable" as const,
          // Never forward capture-wide gaps, provider names or coverage
          // information from a withheld benchmark or fallback.
          limitations: run
            ? [...market.limitations]
            : [
                ...(market.issuer.daily.at(-1)?.provider === "synthetic"
                  ? ["fictional_prices", "short_history"]
                  : []),
                "current_only",
                "publication_unknown",
                "price_return_excludes_dividends",
                ...(market.issuer.daily.at(-1)?.feed === "iex" ? ["single_venue"] : []),
                ...(market.issuer.daily.at(-1)?.provider === "massive"
                  ? ["plan_coverage_unverified"]
                  : []),
              ],
          metrics: measurements.map(({ kind, unit, method, startAt, endAt }) => ({
            kind,
            unit,
            method,
            startAt,
            endAt,
          })),
        },
      }),
      // Keep publication/observation and first availability separate. Never
      // spread a raw article or filing into a model request.
      timeline: market
        ? measurements.map(({ id, endAt, evidenceIds }) => ({
            id,
            eventAt: endAt,
            availableAt: evidenceIds
              .map((id) => receipts.get(id)!)
              .sort()
              .at(-1)!,
          }))
        : evidence.flatMap((item) =>
            item?.availableAt && ids.has(item.id)
              ? [
                  {
                    id: item.id,
                    eventAt: "publishedAt" in item ? item.publishedAt : item.observedAt,
                    availableAt: item.availableAt,
                  },
                ]
              : [],
          ),
      toolResult: agent.lookup
        ? {
            name: agent.lookup,
            evidenceIds: [...state.followUpFindings, ...agent.supplements].map((item) => item.id),
          }
        : null,
      unverifiedCatalyst: agent.assessment ? structuredClone(agent.assessment) : null,
    });
    if (provider.name === "openai") {
      Object.freeze(request.tools);
      Object.freeze(request);
      const approved = (fingerprint: string | undefined) => {
        assertLocalExecution(true, !!market);
        if (!market)
          return (
            fixtureApproved(state, agent) &&
            (!agent.assessment ||
              assessments.get(agent.assessment) === JSON.stringify(agent.assessment))
          );
        return (
          !!fingerprint &&
          fingerprint === boundProcessor(market) &&
          (!prior || assessments.get(prior) === JSON.stringify(agent.technicalAssessment)) &&
          !!verifyMarketQuant(state) &&
          isDeepStrictEqual(authorizedMeasurements(market, state.quant.measurements ?? []), allowed)
        );
      };
      if (!approved(market ? boundProcessor(market) : undefined))
        return { agent: { ...agent, failure: "permission_denied" } };
      requests.set(request, approved);
    }
    const outcome = await ask(provider, request, agent.budget, limits);
    requests.delete(request);
    if ("failure" in outcome) return { agent: { ...agent, failure: outcome.failure } };

    // A function call is a proposal, never a dispatch. A forbidden name or
    // argument cannot redirect the graph, even if it came from a real provider.
    const proposed = call.safeParse(outcome.data);
    if (proposed.success) {
      const { name, arguments: args } = proposed.data.call;
      if (run) {
        const tool = technicalTools.safeParse(name);
        if (task !== "technical" || !tool.success || !researchTools(state).includes(tool.data))
          return { agent: { ...agent, failure: "unauthorized_tool" } };
        if (ToolInput.safeParse(args).data?.symbol !== state.symbol)
          return { agent: { ...agent, failure: "invalid_arguments" } };
        run.pending = tool.data;
        return { agent };
      }
      const tool = toolNames.safeParse(name);
      if (!tool.success || !available(state, task).includes(tool.data)) {
        const failure =
          state.researchAttempts >= limits.maxToolCalls ? "tool_limit" : "unauthorized_tool";
        report?.({
          agent: task,
          field: "call.name",
          reason: failure,
          rule: failure,
          excerpt: "[tool withheld]",
        });
        return { agent: { ...agent, failure } };
      }
      if (ToolInput.safeParse(args).data?.symbol !== state.symbol) {
        report?.({
          agent: task,
          field: "call.arguments",
          reason: "invalid_arguments",
          rule: "issuer_only",
          excerpt: "[arguments withheld]",
        });
        return { agent: { ...agent, failure: "invalid_arguments" } };
      }
      agent.pending = tool.data;
    } else {
      const schema =
        run && market?.eligibility === "current_only"
          ? task === "technical"
            ? eodResponse
            : eodSynthesis
          : task === "technical"
            ? technicalResponse
            : run
              ? technicalSynthesis
              : market
                ? marketResponse
                : responses[task];
      const response = schema.safeParse(outcome.data);
      if (!response.success) {
        report?.({ agent: task, ...schemaIssue(response.error) });
        return { agent: { ...agent, failure: "invalid_output" } };
      }
      const answer = response.data.result;
      if (answer.kind === "assessment" && run) agent.technicalAssessment = answer;
      else if (answer.kind === "assessment") agent.assessment = answer;
      else agent.result = answer;
      // Fail early before feeding a bad Catalyst claim to Synthesis. Verify
      // independently repeats this check on the final state.
      const issue = claimIssue(state, agent.supplements, answer);
      if (!issue && run) {
        // Record local acceptance of the structured response, never a model-supplied clock.
        if (task === "technical") agent.technicalCompletedAt = new Date().toISOString();
        else agent.synthesisCompletedAt = new Date().toISOString();
      }
      if (!issue && answer.kind === "assessment") assessments.set(answer, JSON.stringify(answer));
      if (issue) {
        agent.rejected = true;
        report?.({ agent: task, ...issue });
      }
    }
    return { agent };
  }

  async function lookup(state: Research) {
    const agent = { ...state.agent! };
    const name = agent.pending;
    delete agent.pending;
    const task = agent.assessment ? "synthesis" : "catalyst";
    if (!readers || !name || !available(state, task).includes(name)) {
      return { agent: { ...agent, failure: "unauthorized_tool" } };
    }
    agent.lookup = name;
    try {
      const { supplements, ...update } = await timed(
        agent.budget.deadline,
        limits.timeoutMs,
        (signal) => readTool(name, readers, state, signal),
      );
      return { ...update, agent: { ...agent, supplements } };
    } catch (error) {
      // Empty, invalid, failed and timed-out reads all spend the same attempt.
      agent.failure = error instanceof Deadline ? "timeout" : "tool_error";
      return { researchAttempts: 1 as const, agent };
    }
  }

  return { start, consult, lookup, investigate, maxReads };
}

// Neither an LLM nor a tool chooses a LangGraph edge. Each successful turn
// spends a bounded read, completes an assessment, or ends the model path.
export function superviseAgents(
  state: Research,
  baseline: Pick<Research, "researchDecision" | "missingEvidence" | "terminationReason">,
): typeof baseline {
  const agent = state.agent!;
  if (!state.quant.observation) return baseline;
  let terminationReason: Research["terminationReason"] = null;
  if (agent.failure) terminationReason = "fallback";
  else if (agent.rejected) terminationReason = "rejected";
  else if (agent.result)
    terminationReason = agent.result.kind === "abstain" ? "abstained" : "model_complete";
  const researchDecision = terminationReason
    ? "synthesize"
    : agent.pending || agent.technical?.pending
      ? "follow_up"
      : agent.technical && !agent.technicalAssessment
        ? "consult_technical"
        : agent.assessment || state.snapshot.market
          ? "consult_synthesis"
          : "consult_catalyst";
  return { researchDecision, missingEvidence: baseline.missingEvidence, terminationReason };
}
