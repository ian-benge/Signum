import { z } from "zod";
import {
  ask,
  comparisonLimits,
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
} from "./model";
import type { Research } from "./state";
import { marketBars } from "./market";
import { modelMeasurements } from "./market-policy";
import { verifyMarketQuant } from "./market-verification";
import { schemaIssue, type ValidationIssue } from "./validation";
import {
  readTool,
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
  onDiagnostic?: (event: ValidationIssue & { agent: Agent }) => void;
}
export interface AgentRun {
  budget: Budget;
  pending?: ToolName;
  lookup?: ToolName;
  supplements: Supplement[];
  assessment?: Assessment;
  result?: Proposal | Abstention;
  failure?: string;
  rejected?: boolean;
}
const call = z.strictObject({
  call: z.strictObject({ name: z.string(), arguments: z.unknown() }),
});

export function createHarness(options: ResearchOptions, readers?: ToolReaders) {
  const provider = options.provider ?? mockProvider();
  const development = process.env.NODE_ENV === "development";
  const comparison = development && options.comparison && process.env.SIGNUM_RESEARCH_LIVE === "1";
  const limits = (comparison ? comparisonLimits : Limits).parse(options.limits ?? {});
  const report = development ? options.onDiagnostic : undefined;
  const models = {
    catalyst: modelIds.parse(options.models?.catalyst ?? "gpt-6-luna"),
    synthesis: modelIds.parse(options.models?.synthesis ?? "gpt-6-luna"),
  };
  const allow = {
    catalyst: z.array(toolNames).parse(options.allow?.catalyst ?? toolNames.options),
    synthesis: z.array(toolNames).parse(options.allow?.synthesis ?? toolNames.options),
  };

  function start(): AgentRun {
    return { budget: initialBudget(limits), supplements: [] };
  }

  function available(state: Research, task: Agent) {
    if (!readers || state.snapshot.market) return [];
    return state.researchAttempts < Math.min(limits.maxToolCalls, state.maxResearchAttempts)
      ? [...allow[task]]
      : [];
  }

  async function consult(state: Research, task: Agent) {
    const agent = structuredClone(state.agent!);
    const { market, previousClose, latest, article } = state.snapshot;
    if (
      market &&
      (!market.aiAllowed ||
        task !== "synthesis" ||
        agent.assessment ||
        agent.lookup ||
        agent.supplements.length ||
        !verifyMarketQuant(state))
    )
      return { agent: { ...agent, failure: "ineligible_market_input" } };
    const tools = available(state, task);
    // Facts, metadata and timeline must describe exactly the same projection.
    // The local verifier still checks all measurements, even those withheld.
    const measurements = market ? modelMeasurements(state.quant.measurements ?? []) : [];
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
      ...(market && {
        market: {
          session: market.session,
          catalyst: "unavailable" as const,
          limitations: [...market.limitations],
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
    const outcome = await ask(provider, request, agent.budget, limits);
    if ("failure" in outcome) return { agent: { ...agent, failure: outcome.failure } };

    // A function call is a proposal, never a dispatch. A forbidden name or
    // argument cannot redirect the graph, even if it came from a real provider.
    const proposed = call.safeParse(outcome.data);
    if (proposed.success) {
      const { name, arguments: args } = proposed.data.call;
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
      const response = (market ? marketResponse : responses[task]).safeParse(outcome.data);
      if (!response.success) {
        report?.({ agent: task, ...schemaIssue(response.error) });
        return { agent: { ...agent, failure: "invalid_output" } };
      }
      const answer = response.data.result;
      if (answer.kind === "assessment") agent.assessment = answer;
      else agent.result = answer;
      // Fail early before feeding a bad Catalyst claim to Synthesis. Verify
      // independently repeats this check on the final state.
      const issue = claimIssue(state, agent.supplements, answer);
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

  return { start, consult, lookup };
}

// Neither an LLM nor a tool chooses a LangGraph edge. Each successful turn
// consumes the sole lookup, finishes Catalyst, or terminates the model path.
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
    : agent.pending
      ? "follow_up"
      : agent.assessment || state.snapshot.market
        ? "consult_synthesis"
        : "consult_catalyst";
  return { researchDecision, missingEvidence: baseline.missingEvidence, terminationReason };
}
