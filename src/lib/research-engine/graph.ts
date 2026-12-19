import { END, START, StateGraph } from "@langchain/langgraph";
import { LangChainTracer } from "@langchain/core/tracers/tracer_langchain";
import { createNewsSearch, followUp } from "./follow-up";
import { createHarness, superviseAgents, type ResearchOptions } from "./harness";
import { syntheticReaders } from "./tools";
import { catalyst, loadSnapshot, marketSnapshot, quant, supervise, synthesize } from "./nodes";
import { MarketEvidenceSchema, type MarketEvidence } from "./market";
import {
  ResearchState,
  RunSchema,
  SnapshotSchema,
  type Article,
  type Research,
  type Run,
  type Snapshot,
} from "./state";
import { verifyResearch } from "./verify";

// LangGraph reads the Supervisor's update before calling this router. It writes no state.
function routeResearch({ researchDecision }: Pick<Research, "researchDecision">) {
  return researchDecision;
}

export function createResearchGraph(
  fixture: Snapshot,
  newsIndex: readonly Article[] = [],
  options?: ResearchOptions,
) {
  // Parse a private copy once. Callers supply only the symbol and cutoff to invoke().
  const source = SnapshotSchema.parse(fixture);
  if (source.market) throw new Error("Market captures require the isolated market graph");
  const search = createNewsSearch(newsIndex);
  return compileGraph(source, search, options);
}

function assertLocalExecution(paid: boolean) {
  if (paid && process.env.SIGNUM_RESEARCH_LIVE !== "1")
    throw new Error("Paid market research requires explicit shell opt-in");
  if (
    LangChainTracer.getTraceableRunTree()?.tracingEnabled ||
    [
      "LANGCHAIN_TRACING",
      "LANGCHAIN_TRACING_V2",
      "LANGSMITH_TRACING",
      "LANGSMITH_TRACING_V2",
      "LANGCHAIN_VERBOSE",
    ].some((name) => process.env[name] === "true")
  )
    throw new Error("Disable hosted tracing and verbose logging for market research");
}

export function createMarketResearchGraph(market: MarketEvidence, options?: ResearchOptions) {
  MarketEvidenceSchema.parse(market);
  if (options && !market.aiAllowed) throw new Error("Market AI input is not permitted");
  const paid = options?.provider?.name === "openai";
  assertLocalExecution(paid);
  const graph = compileGraph(marketSnapshot(market), undefined, options);
  // Recheck at invocation, before LangGraph initializes its callback manager.
  // Keep custom callbacks and caller-supplied state out of market runs.
  return {
    async invoke(run: Run) {
      assertLocalExecution(paid);
      return graph.invoke(RunSchema.parse(run));
    },
    async stream(run: Run) {
      assertLocalExecution(paid);
      return graph.stream(RunSchema.parse(run), { streamMode: "updates" });
    },
  };
}

function compileGraph(
  source: Snapshot,
  search: ReturnType<typeof createNewsSearch> | undefined,
  options?: ResearchOptions,
) {
  // Omit options for the original offline graph. An empty object enables the
  // model workflow with a network-free provider. Credentials never enter state.
  const harness = options && createHarness(options, search && syntheticReaders(search));
  return (
    new StateGraph(ResearchState, { input: RunSchema })
      .addNode("LoadSnapshot", (run) => ({
        ...loadSnapshot(run, source),
        ...(harness && { agent: harness.start() }),
      }))
      .addNode("Quant", quant)
      .addNode("Catalyst", catalyst)
      .addNode("Supervisor", (state) => {
        const baseline = supervise(state);
        return harness ? superviseAgents(state, baseline) : baseline;
      })
      .addNode("CatalystModel", (state) => harness!.consult(state, "catalyst"))
      .addNode("SynthesisModel", (state) => harness!.consult(state, "synthesis"))
      .addNode("FollowUp", (state) => {
        if (!search) throw new Error("Market lookups are unavailable");
        return harness ? harness.lookup(state) : followUp(state, search);
      })
      .addNode("Synthesis", synthesize)
      .addNode("Verify", verifyResearch)
      .addEdge(START, "LoadSnapshot")
      // Fan out in one super-step. Both branches read the same snapshot.
      .addEdge("LoadSnapshot", "Quant")
      .addEdge("LoadSnapshot", "Catalyst")
      // One array edge is a barrier. Both writes are visible in the next step.
      .addEdge(["Quant", "Catalyst"], "Supervisor")
      // Choose exactly one successor. A static edge to Synthesis here would run it
      // during the search as well as after the final decision.
      .addConditionalEdges("Supervisor", routeResearch, {
        follow_up: "FollowUp",
        consult_catalyst: "CatalystModel",
        consult_synthesis: "SynthesisModel",
        synthesize: "Synthesis",
      })
      .addEdge("CatalystModel", "Supervisor")
      .addEdge("SynthesisModel", "Supervisor")
      .addEdge("FollowUp", "Supervisor")
      .addEdge("Synthesis", "Verify")
      .addEdge("Verify", END)
      // Compilation checks the wiring and returns a reusable runnable. No work runs yet.
      .compile()
  );
}
