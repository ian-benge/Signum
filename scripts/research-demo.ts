import { exampleRun, exampleSnapshot, followUpArticle } from "../src/lib/research-engine/fixture";
import { createResearchGraph } from "../src/lib/research-engine/graph";
import { traceEvent } from "../src/lib/research-engine/trace";
import { mockProvider, mockReply } from "../src/lib/research-engine/model";
import { runValidation } from "./research-validation";
import { researchSettings } from "./research-env";
import { PersonalReviewError } from "../src/lib/ai/reviewed-grants";

async function main() {
  // Keep the CLI local even if the shell normally enables hosted tracing.
  process.env.LANGSMITH_TRACING = "false";
  process.env.LANGSMITH_TRACING_V2 = "false";
  process.env.LANGCHAIN_TRACING_V2 = "false";
  process.env.LANGCHAIN_VERBOSE = "false";
  delete process.env.LANGCHAIN_TRACING;

  const args = process.argv.slice(2);
  const scenario = args[0] ?? "--existing";
  if (scenario === "--personal-eod") {
    const { runPersonalEod } = await import("./research-market");
    return runPersonalEod(args.slice(1));
  }
  if (scenario === "--evaluate") {
    if (
      args.length !== 2 ||
      args[1] !== "--live" ||
      process.env.NODE_ENV !== "development" ||
      process.env.SIGNUM_RESEARCH_LIVE !== "1"
    )
      throw new Error("Evaluation requires development opt-in");
    const { key } = researchSettings();
    if (!key) throw new Error("Missing research key");
    const { evaluateTechnicalReasoning } = await import("../src/lib/research-engine/harness");
    const { openAIProvider } = await import("../src/lib/research-engine/openai");
    const report = await evaluateTechnicalReasoning(openAIProvider(key));
    console.log(JSON.stringify(report));
    if (!report.score || report.score.passed !== report.score.total) process.exitCode = 1;
    return;
  }
  if (scenario === "--market") {
    const { runMarket } = await import("./research-market");
    return runMarket(args.slice(1));
  }
  // Never turn a misplaced market switch into a paid synthetic run.
  if (args.some((arg) => /^--(?:market|symbol|summary)(?:=|$)/.test(arg))) {
    console.error("Use --market --symbol TICKER [--live] [--summary].");
    process.exitCode = 1;
    return;
  }
  if (scenario === "--live") {
    if (args.slice(1).some((arg) => !["--compare", "--diagnostics", "--explain"].includes(arg))) {
      throw new Error("Unknown live scenario");
    }
    return runValidation(args.slice(1));
  }
  const missingNews = { ...exampleSnapshot, article: null };
  // This teaching view can only display the fixed local mock exchange.
  const offline = process.argv.includes("--explain")
    ? {
        provider: mockProvider((request) => {
          const reply = mockReply(request);
          const { task, systemPrompt, userPrompt, tools } = request;
          console.log(
            JSON.stringify({ mock: task, systemPrompt, userPrompt, tools, reply }, null, 2),
          );
          return reply;
        }),
      }
    : {};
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
      case "--model":
        return createResearchGraph(exampleSnapshot, [], offline);
      case "--model-follow-up":
        return createResearchGraph(missingNews, [followUpArticle], offline);
      case "--model-abstain":
        return createResearchGraph(missingNews, [], offline);
      case "--check-env":
        if (researchSettings().key) {
          console.log("Dedicated research API key is available.");
        } else {
          console.error("A dedicated OPENAI_RESEARCH_API_KEY is required.");
          process.exitCode = 1;
        }
        return;
      default:
        throw new Error("Unknown scenario");
    }
  }
  const graph = buildScenario();
  if (!graph) return;
  // stream() runs the graph once like invoke(), exposing each completed node's write.
  const updates = await graph.stream(exampleRun, { streamMode: "updates" });
  for await (const step of updates) {
    for (const [node, update] of Object.entries(step)) {
      console.log(JSON.stringify(traceEvent(node, update)));
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof PersonalReviewError ? error.message : "Research run failed");
  process.exitCode = 1;
});
