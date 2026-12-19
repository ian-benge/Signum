import { exampleRun, exampleSnapshot, followUpArticle } from "../src/lib/research-engine/fixture";
import { createResearchGraph } from "../src/lib/research-engine/graph";
import { traceEvent } from "../src/lib/research-engine/trace";

async function main() {
  // Keep the CLI local even if the shell normally enables hosted tracing.
  process.env.LANGSMITH_TRACING = "false";
  process.env.LANGCHAIN_TRACING_V2 = "false";
  delete process.env.LANGCHAIN_TRACING;

  const missingNews = { ...exampleSnapshot, article: null };
  const scenario = process.argv[2] ?? "--existing";
  function buildScenario() {
    switch (scenario) {
      case "--existing":
        return createResearchGraph(exampleSnapshot);
      case "--follow-up":
        return createResearchGraph(missingNews, [followUpArticle]);
      case "--no-news":
        return createResearchGraph(missingNews);
      case "--late":
        return createResearchGraph(missingNews, [
          { ...followUpArticle, availableAt: "2026-12-18T14:35:00.001Z" },
        ]);
      case "--unknown":
        return createResearchGraph(missingNews, [{ ...followUpArticle, availableAt: null }]);
      case "--missing-prices":
        return createResearchGraph({ ...missingNews, latest: null }, [followUpArticle]);
      default:
        throw new Error("Unknown scenario");
    }
  }
  const graph = buildScenario();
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
