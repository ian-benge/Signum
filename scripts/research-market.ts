import { licenseConfigFromEnv } from "../src/lib/market-data/licensing";
import { createMarketResearchGraph } from "../src/lib/research-engine/graph";
import type { ResearchOptions } from "../src/lib/research-engine/harness";
import { captureMarket, marketBars, type MarketBar } from "../src/lib/research-engine/market";
import { createMarketSource } from "../src/lib/research-engine/market-source";
import { modelIds } from "../src/lib/research-engine/model";
import { openAIProvider } from "../src/lib/research-engine/openai";
import type { Research } from "../src/lib/research-engine/state";
import { ToolInput } from "../src/lib/research-engine/tools";
import { traceEvent } from "../src/lib/research-engine/trace";
import { marketSettings, researchSettings } from "./research-env";
import { preview } from "./research-validation";

function stop(message: string) {
  console.error(message);
  process.exitCode = 1;
}

function series(bars: readonly MarketBar[]) {
  const last = bars.at(-1);
  if (!last) return { count: 0 };
  return {
    count: bars.length,
    instrumentId: last.instrumentId,
    provider: last.provider,
    feed: last.feed,
    adjustment: last.adjustment,
    interval: last.interval,
    startAt: bars[0].startAt,
    endAt: last.endAt,
    receivedAt: last.receivedAt,
    usedFallback: bars.some((bar) => bar.usedFallback),
  };
}

function report(value: object) {
  console.log(JSON.stringify(value));
}

export async function runMarket([flag, ticker, ...flags]: string[]) {
  const symbol = ToolInput.shape.symbol.safeParse(ticker?.toUpperCase());
  if (
    flag !== "--symbol" ||
    !symbol.success ||
    flags.some((arg) => arg !== "--live" && arg !== "--summary") ||
    new Set(flags).size !== flags.length
  ) {
    return stop("Use --market --symbol TICKER [--live] [--summary].");
  }
  if (process.env.NODE_ENV !== undefined && process.env.NODE_ENV !== "development") {
    return stop("Market research requires development mode.");
  }
  const live = flags.includes("--live");
  const summary = flags.includes("--summary");
  if (live && process.env.SIGNUM_RESEARCH_LIVE !== "1") {
    return stop("Live market research requires SIGNUM_RESEARCH_LIVE=1 in the shell.");
  }
  const env = marketSettings();
  if (env.DEMO_MODE || env.MARKET_DATA_PRIMARY === "mock") {
    return stop("Market research requires a real data provider outside demo mode.");
  }
  let options: ResearchOptions | undefined;
  if (live) {
    const license = licenseConfigFromEnv(env);
    if (!license.acknowledged || !license.permittedSurfaces.includes("ai_analysis_input")) {
      return stop("Market data permissions do not authorize external AI input.");
    }
    const { key, catalystModel, synthesisModel } = researchSettings(
      process.cwd(),
      process.env,
      "gpt-6.3-astra",
    );
    if (!key) return stop("A dedicated OPENAI_RESEARCH_API_KEY is required.");
    // Match the standalone CLI's development default in the harness's explicit
    // development-only limits check. A supplied production/test mode exits above.
    if (process.env.NODE_ENV === undefined) Object.assign(process.env, { NODE_ENV: env.NODE_ENV });
    options = {
      provider: openAIProvider(key),
      models: {
        catalyst: modelIds.parse(catalystModel),
        synthesis: modelIds.parse(synthesisModel),
      },
      comparison: true,
      limits: {
        maxCostMicroUsd: 500_000,
        maxModelCalls: 1,
        maxIterations: 1,
        maxRetries: 0,
        maxToolCalls: 0,
        maxTokens: 20_000,
        maxOutputTokens: 3_000,
        timeoutMs: 45_000,
      },
    };
  }

  const started = performance.now();
  const market = await captureMarket(symbol.data, env, createMarketSource(env));
  const { issuer, benchmark } = market;
  const bars = marketBars(market);
  const aiBlockReason = market.aiAllowed
    ? null
    : !bars.length
      ? "missing_evidence"
      : bars.some((bar) => !bar.aiAllowed)
        ? "signum_surface_or_acknowledgement"
        : "unconfirmed_provider_permission_for_openai";
  report({
    market: market.symbol,
    cutoff: market.cutoff,
    createdAt: market.createdAt,
    session: market.session,
    issuer: { daily: series(issuer.daily), intraday: series(issuer.intraday) },
    benchmark: benchmark && {
      daily: series(benchmark.daily),
      intraday: series(benchmark.intraday),
    },
    limitations: market.limitations,
    catalyst: "unavailable",
    aiAllowed: market.aiAllowed,
    aiBlockReason,
    captureMs: Math.round(performance.now() - started),
  });

  // Per-source permission applies even to derived values and token counting.
  // A declined transmission can still yield a local deterministic verification.
  const graph = createMarketResearchGraph(market, market.aiAllowed ? options : undefined);
  const run = { symbol: market.symbol, cutoff: market.cutoff };
  let quant: Research["quant"] | undefined;
  let agent: Research["agent"];
  let review: Research["modelReview"];
  let verdict: Research["verdict"] | undefined;
  for await (const step of await graph.stream(run)) {
    for (const [node, update] of Object.entries(step)) {
      const { evidenceIds, ...event } = traceEvent(node, update);
      report(summary ? { ...event, evidenceCount: evidenceIds.length } : { ...event, evidenceIds });
      if (!summary && "snapshot" in update && update.snapshot) {
        const { previousClose, latest } = update.snapshot;
        report({ previousClose, latest });
      }
      if ("quant" in update && update.quant) quant = update.quant;
      if ("agent" in update && update.agent) agent = update.agent;
      if ("modelReview" in update && update.modelReview) review = update.modelReview;
      if ("verdict" in update && update.verdict) verdict = update.verdict;
    }
  }
  if (!quant || !verdict) return stop("Incomplete market research run.");
  const measurements = quant.measurements ?? [];
  report({
    measurements: summary ? measurements.map((item) => item.kind) : measurements,
    verification: verdict.reason,
    modelReview: review?.status ?? "not_run",
    elapsedMs: Math.round(performance.now() - started),
  });
  if (!quant.observation) return stop("Missing eligible market prices. No model was called.");
  if (live && !market.aiAllowed) return stop("External market AI input blocked: " + aiBlockReason);
  if (verdict.status === "rejected") return stop("Market verification rejected the observations.");
  if (live) {
    if (!agent || (review?.status !== "review_required" && review?.status !== "abstained")) {
      return stop("Market synthesis did not pass verification.");
    }
    if (!summary) preview(agent);
  }
}
