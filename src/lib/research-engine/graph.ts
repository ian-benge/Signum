import { END, START, StateGraph } from "@langchain/langgraph";
import { ensureConfig } from "@langchain/core/runnables";
import { CallbackManager } from "@langchain/core/callbacks/manager";
import { assertLocalExecution } from "./execution";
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
  if (options?.technical) throw new Error("Technical research requires an approved source");
  if (source.market) throw new Error("Market captures require the isolated market graph");
  const search = createNewsSearch(newsIndex);
  return localGraph(source, search, options);
}

export function createMarketResearchGraph(market: MarketEvidence, options?: ResearchOptions) {
  MarketEvidenceSchema.parse(market);
  if (options && !market.aiAllowed) throw new Error("Market AI input is not permitted");
  if (options && !!options.technical !== (market.eligibility === "historical_sample"))
    throw new Error("Research role does not match the approved projection");
  return localGraph(marketSnapshot(market), undefined, options);
}

function localGraph(
  source: Snapshot,
  search: ReturnType<typeof createNewsSearch> | undefined,
  options?: ResearchOptions,
) {
  const market = !!source.market;
  const paid = options?.provider?.name === "openai";
  function check() {
    assertLocalExecution(paid, market);
    // Parent runnables can propagate arbitrary callbacks without a
    // LangSmith run tree. Registered configure hooks can add them too.
    if (ensureConfig().callbacks || CallbackManager.configure()?.handlers.length)
      throw new Error("Disable inherited tracing callbacks for research");
  }
  check();
  const graph = compileGraph(source, search, options);
  return {
    async invoke(run: Run) {
      check();
      return graph.invoke(RunSchema.parse(run), { recursionLimit: 32 });
    },
    async stream(run: Run, config?: { streamMode: "updates" }) {
      if (config && Object.keys(config).some((key) => key !== "streamMode"))
        throw new Error("Custom callbacks are disabled");
      check();
      const updates = await graph.stream(RunSchema.parse(run), {
        streamMode: "updates",
        recursionLimit: 32,
      });
      if (!market) return updates;
      // A consumer must not be able to change tracing or mutate the evidence
      // between market nodes. At most four archive reads and six model turns.
      const completed = [];
      for await (const update of updates) completed.push(update);
      check();
      return (async function* () {
        for (const update of completed) {
          check();
          yield update;
        }
      })();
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
      .addNode("LoadSnapshot", (run) => {
        // LangGraph can yield during startup. Recheck before exposing any
        // evidence to its channels, including on the first streamed update.
        assertLocalExecution(options?.provider?.name === "openai", !!source.market);
        return {
          ...loadSnapshot(run, source),
          ...(harness && options?.technical && { maxResearchAttempts: harness.maxReads }),
          ...(harness && { agent: harness.start() }),
        };
      })
      .addNode("Quant", quant)
      .addNode("Catalyst", catalyst)
      .addNode("Supervisor", (state) => {
        const baseline = supervise(state);
        return harness ? superviseAgents(state, baseline) : baseline;
      })
      .addNode("CatalystModel", (state) => harness!.consult(state, "catalyst"))
      .addNode("TechnicalModel", (state) => harness!.consult(state, "technical"))
      .addNode("SynthesisModel", (state) => harness!.consult(state, "synthesis"))
      .addNode("FollowUp", (state) => {
        if (state.agent?.technical) return harness!.investigate(state);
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
        consult_technical: "TechnicalModel",
        consult_synthesis: "SynthesisModel",
        synthesize: "Synthesis",
      })
      .addEdge("CatalystModel", "Supervisor")
      .addEdge("TechnicalModel", "Supervisor")
      .addEdge("SynthesisModel", "Supervisor")
      .addEdge("FollowUp", "Supervisor")
      .addEdge("Synthesis", "Verify")
      .addEdge("Verify", END)
      // Compilation checks the wiring and returns a reusable runnable. No work runs yet.
      .compile()
  );
}
