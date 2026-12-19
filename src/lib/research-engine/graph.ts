import { END, START, StateGraph } from "@langchain/langgraph";
import { createNewsSearch, followUp } from "./follow-up";
import { catalyst, loadSnapshot, quant, supervise, synthesize } from "./nodes";
import {
  ResearchState,
  RunSchema,
  SnapshotSchema,
  type Article,
  type Research,
  type Snapshot,
} from "./state";
import { verify } from "./verify";

// LangGraph reads the Supervisor's update before calling this router. It writes no state.
function routeResearch({ researchDecision }: Pick<Research, "researchDecision">) {
  return researchDecision;
}

export function createResearchGraph(fixture: Snapshot, newsIndex: readonly Article[] = []) {
  // Parse a private copy once. Callers supply only the symbol and cutoff to invoke().
  const source = SnapshotSchema.parse(fixture);
  const search = createNewsSearch(newsIndex);
  return (
    new StateGraph(ResearchState, { input: RunSchema })
      .addNode("LoadSnapshot", (run) => loadSnapshot(run, source))
      .addNode("Quant", quant)
      .addNode("Catalyst", catalyst)
      .addNode("Supervisor", supervise)
      .addNode("FollowUp", (state) => followUp(state, search))
      .addNode("Synthesis", synthesize)
      .addNode("Verify", verify)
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
        synthesize: "Synthesis",
      })
      .addEdge("FollowUp", "Supervisor")
      .addEdge("Synthesis", "Verify")
      .addEdge("Verify", END)
      // Compilation checks the wiring and returns a reusable runnable. No work runs yet.
      .compile()
  );
}
