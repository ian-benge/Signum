import { END, START, StateGraph } from "@langchain/langgraph";
import { catalyst, loadSnapshot, quant, synthesize } from "./nodes";
import { ResearchState, RunSchema, SnapshotSchema, type Snapshot } from "./state";
import { verify } from "./verify";

export function createResearchGraph(fixture: Snapshot) {
  // Parse a private copy once. Callers supply only the symbol and cutoff to invoke().
  const source = SnapshotSchema.parse(fixture);
  return (
    new StateGraph(ResearchState, { input: RunSchema })
      .addNode("LoadSnapshot", (run) => loadSnapshot(run, source))
      .addNode("Quant", quant)
      .addNode("Catalyst", catalyst)
      .addNode("Synthesis", synthesize)
      .addNode("Verify", verify)
      .addEdge(START, "LoadSnapshot")
      // Fan out in one super-step. Both branches read the same snapshot.
      .addEdge("LoadSnapshot", "Quant")
      .addEdge("LoadSnapshot", "Catalyst")
      // One array edge is a barrier. Both writes are visible in the next step.
      .addEdge(["Quant", "Catalyst"], "Synthesis")
      .addEdge("Synthesis", "Verify")
      .addEdge("Verify", END)
      // Compilation checks the wiring and returns a reusable runnable. No work runs yet.
      .compile()
  );
}
