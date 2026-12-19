import { exampleRun, exampleSnapshot, followUpArticle } from "../src/lib/research-engine/fixture";
import { createResearchGraph } from "../src/lib/research-engine/graph";
import type { AgentRun, ResearchOptions } from "../src/lib/research-engine/harness";
import { modelIds } from "../src/lib/research-engine/model";
import { openAIProvider } from "../src/lib/research-engine/openai";
import { traceEvent } from "../src/lib/research-engine/trace";
import { researchSettings } from "./research-env";

// Only for permitted development previews after verification. Omit arbitrary
// provider fields, reasoning items, rejected answers, and credential-like text.
function excerpt(value: string) {
  const text = value
    .normalize("NFKC")
    .replace(/[\p{C}\s]+/gu, " ")
    .trim();
  if (
    /@|:\/\/|[\\_=]|(?:sk|rk)-|bearer|secret|token|password|credential|api[ -]?key|[\w-]{28}/iu.test(
      text,
    )
  )
    return "[redacted]";
  return text.length <= 240 ? text : text.slice(0, 237) + "...";
}

export function preview(agent: AgentRun) {
  const { result } = agent;
  const assessment = agent.technicalAssessment ?? agent.assessment;
  if (assessment) {
    console.log(
      JSON.stringify({
        response: "assessment",
        observations: assessment.observations,
        factualClaims: assessment.factualClaims,
        interpretation: excerpt(assessment.interpretation),
        alternative: excerpt(assessment.competingExplanations[0]),
        missing: assessment.missingInformation.map(excerpt),
      }),
    );
  }
  if (result?.kind === "hypothesis") {
    console.log(
      JSON.stringify({
        response: result.kind,
        title: excerpt(result.title),
        securities: result.securities,
        observations: result.observations,
        factualClaims: result.factualClaims,
        mechanism: excerpt(result.inference.mechanism),
        evidenceIds: result.inference.evidenceIds,
        direction: excerpt(result.prediction.direction),
        timeframe: result.prediction.timeframe,
        counterargument: excerpt(result.counterarguments[0]),
        falsifier: excerpt(result.invalidationConditions[0]),
        risk: excerpt(result.risks[0]),
        missing: result.missingInformation.map(excerpt),
      }),
    );
  } else if (result) {
    console.log(
      JSON.stringify({ response: result.kind, missing: result.missingInformation.map(excerpt) }),
    );
  }
}

async function validate(options: ResearchOptions, missingNews: boolean, diagnostics: boolean) {
  const fixture = missingNews ? { ...exampleSnapshot, article: null } : exampleSnapshot;
  const graph = createResearchGraph(fixture, [followUpArticle], options);
  const started = performance.now();
  let agent: AgentRun | undefined;
  let status: string | undefined;
  for await (const step of await graph.stream(exampleRun, { streamMode: "updates" })) {
    for (const [node, update] of Object.entries(step)) {
      console.log(JSON.stringify(traceEvent(node, update)));
      if ("agent" in update && update.agent) agent = update.agent;
      if ("modelReview" in update && update.modelReview) status = update.modelReview.status;
    }
  }
  if (!agent || !status) throw new Error("Incomplete research run");
  const elapsedMs = Math.round(performance.now() - started);
  if (diagnostics && (status === "review_required" || status === "abstained")) preview(agent);
  if (status === "fallback" || status === "rejected") process.exitCode = 1;
  return { status, elapsedMs, budget: agent.budget };
}

export async function runValidation(args: string[]) {
  // Check shell opt-in before reading the file. The file cannot enable either mode.
  if (process.env.SIGNUM_RESEARCH_LIVE !== "1") {
    console.error(
      "Live smoke requires SIGNUM_RESEARCH_LIVE=1 and a dedicated OPENAI_RESEARCH_API_KEY.",
    );
    process.exitCode = 1;
    return;
  }
  const comparison = args.includes("--compare");
  const development = process.env.NODE_ENV === "development";
  if (comparison && !development) {
    console.error("Comparison requires NODE_ENV=development.");
    process.exitCode = 1;
    return;
  }
  const { key, catalystModel, synthesisModel } = researchSettings();
  if (!key) {
    console.error("A dedicated OPENAI_RESEARCH_API_KEY is required.");
    process.exitCode = 1;
    return;
  }
  const diagnostics = development && args.includes("--diagnostics");
  const options: ResearchOptions = {
    provider: openAIProvider(
      key,
      diagnostics ? (httpError) => console.log(JSON.stringify({ httpError })) : undefined,
    ),
    onDiagnostic: diagnostics
      ? (diagnostic) => console.log(JSON.stringify({ diagnostic }))
      : undefined,
    limits: { maxCostMicroUsd: 150_000, maxModelCalls: 3, maxRetries: 0 },
  };
  if (!comparison) {
    options.models = {
      catalyst: modelIds.parse(catalystModel),
      synthesis: modelIds.parse(synthesisModel),
    };
    await validate(options, false, diagnostics);
    return;
  }

  // Fixed paired experiment, sequential, no retries. Even full reservations
  // for all four invocations are below the approved $5 session allowance.
  const total = {
    modelCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    estimatedNanoUsd: 0,
    reservedNanoUsd: 0,
  };
  for (const model of ["gpt-6-luna", "gpt-6.3-astra"] as const) {
    for (const missingNews of [false, true]) {
      const remaining = Math.floor((5_000_000_000 - total.reservedNanoUsd) / 1000);
      if (remaining <= 0) throw new Error("Comparison budget exhausted");
      const scenario = missingNews ? "missing-news" : "existing";
      console.log(JSON.stringify({ model, scenario }));
      const { status, elapsedMs, budget } = await validate(
        {
          ...options,
          comparison: true,
          models: { catalyst: model, synthesis: model },
          limits: {
            ...options.limits,
            maxCostMicroUsd: Math.min(500_000, remaining),
            maxTokens: 20_000,
            maxOutputTokens: 3_000,
            timeoutMs: 45_000,
            runTimeoutMs: 145_000,
          },
        },
        missingNews,
        diagnostics,
      );
      for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += budget[key];
      console.log(JSON.stringify({ model, scenario, status, elapsedMs, total }));
      if (
        budget.attempts.some((row) =>
          ["timeout", "provider_error", "usage_mismatch"].includes(row.status),
        )
      )
        return;
    }
  }
}
