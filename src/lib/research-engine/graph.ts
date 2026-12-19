import { END, START, StateGraph } from "@langchain/langgraph";
import { createNewsSearch, followUp } from "./follow-up";
import { createHarness, superviseAgents, type ResearchOptions } from "./harness";
import { syntheticReaders } from "./tools";
import { catalyst, loadSnapshot, quant, supervise, synthesize } from "./nodes";
import {
  ResearchState,
  RunSchema,
  SnapshotSchema,
  type Article,
  type Research,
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
  const search = createNewsSearch(newsIndex);
  // Omit options for the original offline graph. An empty object enables the
  // model workflow with a network-free provider. Credentials never enter state.
  const harness = options && createHarness(options, syntheticReaders(search));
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
      .addNode("FollowUp", (state) => (harness ? harness.lookup(state) : followUp(state, search)))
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
