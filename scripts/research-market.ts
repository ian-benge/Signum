import { mkdirSync, lstatSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { marketFacts } from "../src/lib/research-engine/claims";
import { forecastTiming } from "../src/lib/research-engine/forecast-timing";
import { withPersonalEodReview } from "../src/lib/ai/reviewed-grants";
import { surfaceAllows } from "../src/lib/ai/evidence-policy";
import { assertLocalExecution } from "../src/lib/research-engine/execution";
import { createMarketResearchGraph } from "../src/lib/research-engine/graph";
import type { ResearchOptions } from "../src/lib/research-engine/harness";
import {
  authorizedMeasurements,
  captureEquityArchive,
  captureMarket,
  fictionalMarket,
  marketBars,
  type MarketBar,
} from "../src/lib/research-engine/market";
import {
  createMarketSource,
  credentialFingerprint,
} from "../src/lib/research-engine/market-source";
import { modelIds } from "../src/lib/research-engine/model";
import {
  massiveTechnicalProjection,
  modelMeasurements,
} from "../src/lib/research-engine/market-policy";
import { archiveLicense, isArchiveSymbol } from "../src/lib/research-engine/equity-archive";
import { latestTechnicalFindings, technicalView } from "../src/lib/research-engine/technical";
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

export async function runPersonalEod(args: string[]) {
  const symbol = args[0]?.toUpperCase();
  if (args.length !== 1 || (symbol !== "NVDA" && symbol !== "AAPL"))
    return stop("Use --personal-eod NVDA or --personal-eod AAPL.");
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.VERCEL ||
    process.env.CI ||
    process.env.SIGNUM_RESEARCH_LIVE !== "1" ||
    !process.stdin.isTTY ||
    !process.stdout.isTTY
  )
    return stop("Use an interactive development terminal with SIGNUM_RESEARCH_LIVE=1.");
  assertLocalExecution(true);
  const env = marketSettings();
  const research = researchSettings(process.cwd(), process.env, "gpt-6.3-astra");
  if (
    env.DEMO_MODE ||
    env.MARKET_DATA_LICENSE_SCOPE !== "single_user_development" ||
    !env.MARKET_DATA_LICENSE_ACKNOWLEDGED ||
    !env.MASSIVE_API_KEY ||
    !/^https:\/\/api\.massive\.com\/?$/.test(env.MASSIVE_API_BASE_URL) ||
    !research.key?.startsWith("sk-proj-") ||
    research.technicalModel !== "gpt-6.3-astra" ||
    research.synthesisModel !== "gpt-6.3-astra"
  )
    return stop("Check the personal Massive EOD settings and dedicated Astra project key.");
  await withPersonalEodReview(symbol, env.MASSIVE_API_KEY, research.key, () =>
    runMarket(
      ["--symbol", symbol, "--provider", "massive", "--live", "--context", "rich", "--explain"],
      true,
    ),
  );
}

export async function runMarket([flag, ticker, ...flags]: string[], savePrivate = false) {
  const synthetic = flag === "--fictional" && ticker === "--live" && flags.length === 0;
  function option(name: string) {
    const i = flags.indexOf(name);
    return i < 0 ? undefined : (flags.splice(i, 2)[1] ?? "");
  }
  const provider = option("--provider");
  const archive = provider === "kaggle";
  const contextOption = option("--context");
  const readOption = option("--reads");
  const context = contextOption ?? "light";
  const eod = provider === "massive" && flags.includes("--live") && context === "rich";
  const technical = archive || eod;
  const reads = readOption ?? "4";
  const explain = flags.includes("--explain");
  if (
    (provider !== undefined && !["alpaca", "massive", "kaggle"].includes(provider)) ||
    (!technical && (contextOption !== undefined || readOption !== undefined)) ||
    (context !== "light" && context !== "rich") ||
    !/^[0-4]$/.test(reads) ||
    (explain && flags.includes("--summary"))
  )
    return stop("Invalid provider or context options.");
  const observations = flags.includes("--observations");
  const symbol = ToolInput.shape.symbol.safeParse(synthetic ? "QFLX" : ticker?.toUpperCase());
  if (
    (!synthetic && flag !== "--symbol") ||
    !symbol.success ||
    (observations && flags.length !== 1) ||
    flags.some((arg) => !["--live", "--summary", "--observations", "--explain"].includes(arg)) ||
    new Set(flags).size !== flags.length
  ) {
    return stop(
      "Use --market --symbol TICKER [--provider alpaca|massive|kaggle] [--live] [--summary|--explain] or --observations.",
    );
  }
  if (process.env.NODE_ENV !== undefined && process.env.NODE_ENV !== "development") {
    return stop("Market research requires development mode.");
  }
  const live = synthetic || flags.includes("--live");
  const summary = observations || flags.includes("--summary");
  if (live && process.env.SIGNUM_RESEARCH_LIVE !== "1") {
    return stop("Live market research requires SIGNUM_RESEARCH_LIVE=1 in the shell.");
  }
  assertLocalExecution(live);
  // Match the standalone CLI's default to the explicit development checks.
  // A supplied production/test mode exits above.
  if (process.env.NODE_ENV === undefined) Object.assign(process.env, { NODE_ENV: "development" });
  if (archive && !isArchiveSymbol(symbol.data))
    return stop("Kaggle v3 supports NVDA, AAPL, JPM, XOM and SPY.");
  if (eod && !["NVDA", "AAPL"].includes(symbol.data))
    return stop("Personal Massive technical research is limited to NVDA or AAPL with SPY.");
  const env = synthetic || archive ? null : marketSettings();
  if (env && (provider === "massive" || provider === "alpaca")) {
    env.MARKET_DATA_PRIMARY = provider;
    env.MARKET_DATA_FALLBACK = "none";
  }
  if (env && (env.DEMO_MODE || env.MARKET_DATA_PRIMARY === "mock")) {
    return stop("Market research requires a real data provider outside demo mode.");
  }
  let options: ResearchOptions | undefined;
  let processor: string | undefined;
  if (live && (archive || synthetic || env?.MARKET_DATA_LICENSE_ACKNOWLEDGED)) {
    const { key, catalystModel, synthesisModel, technicalModel } = researchSettings(
      process.cwd(),
      process.env,
      "gpt-6.3-astra",
    );
    if (!key) return stop("A dedicated OPENAI_RESEARCH_API_KEY is required.");
    if (eod && (technicalModel !== "gpt-6.3-astra" || synthesisModel !== "gpt-6.3-astra"))
      return stop("Personal Massive technical research requires Astra for both roles.");
    processor = credentialFingerprint("openai", key);
    options = {
      provider: openAIProvider(key, explain ? (error) => report({ http: error }) : undefined),
      ...(explain && {
        onDiagnostic: ({ agent, field, reason, rule }) =>
          report({ diagnostic: { agent, field, reason, rule } }),
      }),
      ...(technical && { technical: context }),
      models: {
        technical: modelIds.parse(technicalModel),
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
        maxOutputTokens: eod ? 4_096 : 3_000,
        timeoutMs: eod ? 85_000 : 45_000,
        ...(technical && {
          maxModelCalls: Number(reads) + 2,
          maxIterations: Number(reads) + 2,
          maxToolCalls: Number(reads),
          maxTokens: 40_000,
          maxCostMicroUsd: 1_000_000,
          runTimeoutMs: 180_000,
        }),
      },
    };
  }

  const started = performance.now();
  const market = archive
    ? await captureEquityArchive(symbol.data, processor).catch(() => null)
    : env
      ? await captureMarket(
          symbol.data,
          env,
          createMarketSource(env),
          undefined,
          processor,
          eod ? massiveTechnicalProjection : undefined,
        )
      : fictionalMarket(processor!);
  if (!market)
    return stop(
      "Historical provider unavailable or archive integrity check failed. No model was called.",
    );
  const { issuer, benchmark } = market;
  const bars = marketBars(market);
  const aiBlockReason = market.aiAllowed
    ? null
    : archive
      ? live
        ? "archive_projection_not_permitted"
        : "no_processor_selected"
      : !bars.length
        ? "missing_evidence"
        : !env?.MARKET_DATA_LICENSE_ACKNOWLEDGED || !market.issuer.daily.at(-1)?.aiAllowed
          ? "signum_surface_or_acknowledgement"
          : !live
            ? "no_processor_selected"
            : "unconfirmed_provider_permission_for_openai";
  report({
    market: market.symbol,
    eligibility: market.eligibility,
    currentPersonalResearch:
      issuer.daily.length >= 2 &&
      issuer.daily.every((bar) => surfaceAllows(bar, "current_personal_research")),
    ...(archive && { archiveLicense }),
    ...(technical && { context, maxInvestigations: Number(reads) }),
    ...(eod && { projection: massiveTechnicalProjection }),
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
    providerAuthorization: synthetic
      ? "fictional_only"
      : market.aiAllowed
        ? "matched"
        : "unverified",
    ...(!archive &&
      live &&
      !market.aiAllowed && {
        required:
          "Confirm account, feed, indicator combination and both OpenAI endpoints before enabling a reviewed grant.",
      }),
    scope: "personal_inference",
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
      const read =
        node === "FollowUp" && "agent" in update && !update.agent?.failure
          ? update.agent?.technical
          : undefined;
      const added = read
        ? latestTechnicalFindings(authorizedMeasurements(market, quant?.measurements ?? []), read)
        : [];
      const ids = [...evidenceIds, ...added.map((row) => row.id)];
      report(
        summary || explain
          ? {
              ...event,
              evidenceCount: ids.length,
              ...(added.length && { added: added.map((row) => row.kind) }),
            }
          : { ...event, evidenceIds: ids },
      );
      if (!summary && !explain && "snapshot" in update && update.snapshot) {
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
  const allowed = authorizedMeasurements(market, measurements);
  const authorized = agent?.technical ? technicalView(allowed, agent.technical) : allowed;
  const budget = agent?.budget;
  report({
    ...(observations &&
      verdict.reason === "verified_market_observations" && {
        localObservations: modelMeasurements(measurements, true).map(
          ({ kind, value, unit, startAt, endAt }) => ({
            kind,
            value,
            unit,
            startAt,
            endAt,
          }),
        ),
      }),
    authorizedContext: summary ? authorized.map((item) => item.kind) : marketFacts(authorized),
    tools: agent?.technical?.reads ?? [],
    ...(eod &&
      !summary && {
        attempts: budget?.attempts,
        permittedMeasurements: marketFacts(allowed),
        requiresReview: review?.requiresReview,
      }),
    modelCalls: budget?.modelCalls ?? 0,
    inputTokens: budget?.inputTokens ?? 0,
    outputTokens: budget?.outputTokens ?? 0,
    estimatedUsd: (budget?.estimatedNanoUsd ?? 0) / 1e9,
    reservedUsd: (budget?.reservedNanoUsd ?? 0) / 1e9,
    measurements: summary || explain ? measurements.map((item) => item.kind) : measurements,
    verification: verdict.reason,
    modelReview: review?.status ?? "not_run",
    reviewReason: review?.reason,
    checkedIds: verdict.checkedIds.length,
    elapsedMs: Math.round(performance.now() - started),
  });
  if (!quant.observation) return stop("Missing eligible market prices. No model was called.");
  if (live && !market.aiAllowed) return stop("External market AI input blocked: " + aiBlockReason);
  if (verdict.status === "rejected") return stop("Market verification rejected the observations.");
  if (live) {
    if (!agent || (review?.status !== "review_required" && review?.status !== "abstained")) {
      return stop("Market synthesis did not pass verification.");
    }
    if (!summary && eod) {
      const verifiedAt = new Date().toISOString();
      const timing =
        agent.result?.kind === "hypothesis" && agent.synthesisCompletedAt
          ? forecastTiming(
              issuer.daily.at(-1)!.endAt,
              bars
                .map((bar) => bar.receivedAt)
                .sort()
                .at(-1)!,
              market.cutoff,
              agent.synthesisCompletedAt,
              verifiedAt,
              agent.result.prediction.timeframe.count,
            )
          : null;
      const output = {
        assessment: agent.technicalAssessment ?? null,
        technicalCompletedAt: agent.technicalCompletedAt,
        synthesisCompletedAt: agent.synthesisCompletedAt,
        resultStage: agent.synthesisCompletedAt ? "synthesis" : "technical",
        result: agent.result,
        timing,
      };
      report(output);
      if (savePrivate) {
        // A dedicated, Git-ignored directory. Do not follow a junction or
        // overwrite a prior report. Never serialize source bars or credentials.
        const base = join(process.cwd(), ".signum");
        for (const dir of [base, join(base, "private")]) {
          mkdirSync(dir, { recursive: true, mode: 0o700 });
          const stat = lstatSync(dir);
          if (!stat.isDirectory() || stat.isSymbolicLink())
            throw new Error("Unsafe private output directory");
        }
        const file = ".signum/private/" + market.symbol + "-" + randomUUID() + ".json";
        writeFileSync(
          join(process.cwd(), file),
          JSON.stringify(
            {
              ...output,
              symbol: market.symbol,
              comparison: "SPY",
              projection: massiveTechnicalProjection,
              cutoff: market.cutoff,
              issuer: series(issuer.daily),
              benchmark: series(benchmark!.daily),
              referencePrices: {
                issuer: issuer.daily.at(-1)!.close,
                SPY: benchmark!.daily.at(-1)!.close,
              },
              measurements: measurements.map(
                ({ kind, id, value, unit, method, startAt, endAt }) => ({
                  kind,
                  id,
                  value,
                  unit,
                  method,
                  startAt,
                  endAt,
                }),
              ),
              sent: marketFacts(authorized),
              limitations: market.limitations,
              tools: agent.technical?.reads,
              verification: verdict.reason,
              review: review.status,
              reviewReason: review.reason,
              requiresReview: review.requiresReview,
              checkedIds: verdict.checkedIds.length,
              attempts: budget?.attempts,
              estimatedUsd: (budget?.estimatedNanoUsd ?? 0) / 1e9,
            },
            null,
            2,
          ) + "\n",
          { flag: "wx", mode: 0o600 },
        );
        report({ privateReport: file });
      }
    } else if (!summary) preview(agent);
  }
}
