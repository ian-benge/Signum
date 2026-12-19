import { exampleRun, exampleSnapshot } from "../src/lib/research-engine/fixture";
import { createResearchGraph } from "../src/lib/research-engine/graph";
import { traceEvent } from "../src/lib/research-engine/trace";

async function main() {
  // Keep the CLI local even if the shell normally enables hosted tracing.
  process.env.LANGSMITH_TRACING = "false";
  process.env.LANGCHAIN_TRACING_V2 = "false";
  delete process.env.LANGCHAIN_TRACING;

  const graph = createResearchGraph({
    ...exampleSnapshot,
    article: process.argv.includes("--no-news") ? null : exampleSnapshot.article,
  });
  // stream() runs the graph once like invoke(), exposing each completed node's write.
  const updates = await graph.stream(exampleRun, { streamMode: "updates" });
  for await (const step of updates) {
    for (const [node, update] of Object.entries(step)) {
      console.log(JSON.stringify(traceEvent(node, update)));
    }
  }
}

main().catch(() => {
  console.error("Offline research run failed");
  process.exitCode = 1;
});
