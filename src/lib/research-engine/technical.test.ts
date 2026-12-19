import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { archiveDigests, archiveLicense } from "../ai/reviewed-grants";
import { permitsProcessing, surfaceAllows } from "../ai/evidence-policy";
import * as archive from "./equity-archive";
import { createMarketResearchGraph } from "./graph";
import { authorizedMeasurements, captureEquityArchive, type MarketBar } from "./market";
import { credentialFingerprint } from "./market-source";
import { marketMeasurements } from "./market-quant";
import { mockProvider, type ModelRequest } from "./model";
import { openAIProvider } from "./openai";
import { verifyResearch } from "./verify";
import { latestTechnicalFindings, technicalTools } from "./technical";
import { calibrationRequest, scoreCalibration } from "./calibration";
import { evaluateTechnicalReasoning } from "./harness";

function sample(ticker = "NVDA") {
  const dates = Array.from({ length: 59 }, (_, i) => new Date(Date.UTC(2017, 8, 13 + i))).filter(
    (date) => date.getUTCDay() !== 0 && date.getUTCDay() !== 6,
  );
  return [
    "Date,Open,High,Low,Close,Volume,OpenInt",
    ...dates.map((date, i) => {
      const close = 100 + (ticker === "SPY" ? i % 3 : i);
      return [
        date.toISOString().slice(0, 10),
        close,
        close + 1,
        close - 1,
        close,
        999997 + i,
        0,
      ].join(",");
    }),
  ].join("\n");
}
const key = "unit-test-project";
const project = credentialFingerprint("openai", key);
function simulateArchive(withBenchmark = true) {
  // Simulate only the reviewed download boundary. Keep all policy, projection,
  // request, tool and verifier checks active for both instruments.
  vi.spyOn(archive, "archiveVersion").mockImplementation(
    (bar) => archiveDigests[bar.symbol as keyof typeof archiveDigests],
  );
  vi.spyOn(archive, "readArchiveSeries").mockImplementation(async (symbol) => {
    if (!withBenchmark && symbol === "SPY") throw new Error("Unavailable benchmark");
    const receivedAt = "2026-12-18T21:00:00.000Z";
    const daily = archive.parseArchiveWindow(sample(symbol)).map((item, i): MarketBar =>
      Object.freeze({
        ...item,
        id: "private-bar-" + symbol + "-" + i,
        instrumentId: "kaggle:" + symbol,
        symbol,
        provider: "kaggle",
        feed: "eod",
        latency: "eod",
        interval: "1d",
        adjustment: "split_dividend",
        usedFallback: false,
        licenseScopeId: archiveLicense.reference,
        acknowledged: true,
        permittedSurfaces: ["server_calculations", "personal_research_input"] as const,
        aiAllowed: true,
        currency: "USD",
        publishedAt: null,
        requestedAt: receivedAt,
        receivedAt,
      } as const),
    );
    return Object.freeze({ daily: Object.freeze(daily), intraday: [] });
  });
  return captureEquityArchive("NVDA", project);
}
const answer = (request: ModelRequest) => {
  const observations = request.context.observations.slice(0, 2);
  if (request.tools.length)
    return { call: { name: request.tools[0], arguments: { symbol: "NVDA" } } };
  if (request.task === "technical")
    return {
      result: {
        kind: "assessment",
        observations,
        factualClaims: [],
        interpretation: "The advance could persist.",
        competingExplanations: ["Participation may be temporary."],
        missingInformation: [],
      },
    };
  return {
    result: {
      kind: "hypothesis",
      observations,
      factualClaims: [],
      title: "Persistence",
      category: "Trend",
      securities: ["NVDA"],
      inference: {
        mechanism: "Participation might persist.",
        evidenceIds: observations.flatMap((o) => o.evidenceIds),
      },
      prediction: { direction: "A higher close.", timeframe: { count: 3, unit: "sessions" } },
      counterarguments: ["Strength could fade."],
      risks: ["Volatility could increase."],
      missingInformation: [],
      invalidationConditions: ["An unchanged or lower terminal close."],
    },
  };
};

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("SIGNUM_RESEARCH_LIVE", "1");
  vi.stubEnv("VERCEL", undefined);
  vi.setSystemTime(new Date("2026-12-18T21:00:01Z"));
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unexpected network access")));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("explicit historical source", () => {
  it("validates every session and uses Eastern ends across the DST change", () => {
    const text = sample();
    const rows = archive.parseArchiveWindow(text);
    expect(rows).toHaveLength(43);
    expect(rows[0].endAt).toBe("2017-09-13T20:00:00.000Z");
    expect(rows.at(-1)?.endAt).toBe("2017-11-10T21:00:00.000Z");
    for (const bad of [
      text.replace("2017-11-10", "2017-11-09"),
      text.replace("100,101", "100,0"),
      text.replace("2017-11-10", "2017-11-13"),
      text.replace("999997", "NaN"),
      text.split("\n").slice(0, -1).join("\n"),
    ])
      expect(() => archive.parseArchiveWindow(bad)).toThrow();
  });

  it("does not grant access to valid-looking bytes or follow arbitrary redirects", async () => {
    await expect(captureEquityArchive("ABC", project)).rejects.toThrow(/Unsupported/);
    expect(fetch).not.toHaveBeenCalled();
    vi.mocked(fetch).mockResolvedValueOnce(new Response(sample()));
    await expect(captureEquityArchive("SPY", project)).rejects.toThrow(/content changed/);
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.redirect("https://example.invalid/archive", 302),
    );
    await expect(captureEquityArchive("SPY", project)).rejects.toThrow(/redirect/);
    expect(fetch).toHaveBeenCalledTimes(2);
    vi.stubEnv("NODE_ENV", "production");
    await expect(captureEquityArchive("NVDA", project)).rejects.toThrow(/local development/);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("checks source version, every use, processor and destination independently", async () => {
    const market = await simulateArchive();
    const row = market.issuer.daily[0];
    const request = {
      application: "research_cli",
      use: "personal_inference",
      destination: "openai",
      projection: "research-historical-technical@v1",
      retention: "store_false_default_monitoring_private_output",
      processorFingerprint: project,
    } as const;
    expect(permitsProcessing(row, archiveDigests.NVDA, request)).toBe(true);
    expect(permitsProcessing(row, archiveDigests.SPY, request)).toBe(false);
    for (const destination of [
      "gateway",
      "openai_web",
      "research_store",
      "external_recipient",
    ] as const)
      expect(permitsProcessing(row, archiveDigests.NVDA, { ...request, destination })).toBe(false);
    for (const use of [
      "current_personal_research",
      "historical_replay",
      "historical_storage",
      "external_redistribution",
      "production_inference",
      "hosted_trace",
    ] as const)
      expect(surfaceAllows(row, use)).toBe(false);
    expect(authorizedMeasurements({ ...market }, marketMeasurements(market))).toHaveLength(0);
    const wrong = createMarketResearchGraph(market, {
      technical: "light",
      comparison: true,
      provider: openAIProvider("wrong"),
    });
    expect((await wrong.invoke(market)).modelReview?.reason).toBe("permission_denied");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("bounded technical investigation", () => {
  it("traces only the additional permitted evidence for each completed investigation", async () => {
    const market = await simulateArchive();
    const allowed = authorizedMeasurements(market, marketMeasurements(market));
    expect(
      latestTechnicalFindings(allowed, { context: "rich", reads: ["analyzeVolumeBehavior"] }).map(
        (row) => row.kind,
      ),
    ).toEqual(["relative_volume_5_vs_20_session"]);
    expect(
      latestTechnicalFindings(allowed, {
        context: "rich",
        reads: ["analyzeVolumeBehavior", "analyzeVolatilityRegime"],
      }).map((row) => row.kind),
    ).toEqual(["intraday_return_pct", "realized_volatility_5_session_pct"]);
    expect(
      latestTechnicalFindings([], { context: "rich", reads: ["analyzeVolumeBehavior"] }),
    ).toEqual([]);
  });

  it("sends the same approved issuer facts to both HTTP endpoints if SPY is unavailable", async () => {
    const market = await simulateArchive(false);
    const requests: { url: string; body: Record<string, unknown> }[] = [];
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      requests.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      if (String(url).endsWith("/input_tokens")) return Response.json({ input_tokens: 1234 });
      const text = JSON.stringify({
        result: { kind: "abstain", missingInformation: ["Aligned benchmark data is unavailable."] },
      });
      return Response.json({
        status: "completed",
        usage: { input_tokens: 1234, output_tokens: 40 },
        output: [{ type: "message", content: [{ type: "output_text", text }] }],
      });
    });
    const state = await createMarketResearchGraph(market, {
      technical: "rich",
      comparison: true,
      provider: openAIProvider(key),
    }).invoke(market);
    expect(state.modelReview?.status).toBe("abstained");
    expect(requests.map((request) => request.url)).toEqual([
      "https://api.openai.com/v1/responses/input_tokens",
      "https://api.openai.com/v1/responses",
    ]);
    const [count, gen] = requests;
    expect(gen.body).toEqual({
      ...count.body,
      store: false,
      service_tier: "default",
      max_output_tokens: 1500,
    });
    expect(gen.body.input).toContain("benchmark_unavailable");
    expect(gen.body.input).toContain("return_pct");
    expect(gen.body.input).not.toMatch(
      /spy_|private-bar|change_usd|999997|unit-test-project|volume_shares|sma_20_session_usd/,
    );
    expect(JSON.stringify(gen.body.tools)).not.toContain("compareBenchmarkPerformance");
  });

  it("rejects an assessment without the issuer return before synthesis", async () => {
    const market = await simulateArchive();
    const fn = vi.fn((request: ModelRequest) => ({
      result: {
        kind: "assessment",
        observations: request.context.observations.slice(1, 3),
        factualClaims: [],
        interpretation: "Momentum may persist.",
        competingExplanations: ["Strength may fade."],
        missingInformation: [],
      },
    }));
    const state = await createMarketResearchGraph(market, {
      technical: "light",
      provider: mockProvider(fn),
    }).invoke(market);
    expect(state.modelReview?.reason).toBe("missing_price_anchor");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it.each([0, 1, 4])(
    "accumulates only the %i requested views, then verifies both agents",
    async (maxToolCalls) => {
      const market = await simulateArchive();
      const fn = vi.fn(answer);
      const graph = createMarketResearchGraph(market, {
        technical: "light",
        provider: mockProvider(fn),
        limits: { maxToolCalls, maxTokens: 40000 },
      });
      const state = await graph.invoke(market);
      expect(state.agent?.technical?.reads).toEqual(technicalTools.options.slice(0, maxToolCalls));
      expect(state.researchAttempts).toBe(maxToolCalls);
      expect(fn).toHaveBeenCalledTimes(maxToolCalls + 2);
      expect(fn.mock.calls[0][0].context.observations).toHaveLength(4);
      expect(fn.mock.calls.at(-1)![0].context.technical?.tentativeAssessment?.kind).toBe(
        "assessment",
      );
      expect(state.modelReview?.status).toBe("review_required");
      expect(state.verdict.checkedIds).toHaveLength(107);
      for (const [request] of fn.mock.calls) {
        expect(request.userPrompt).not.toMatch(
          /private-bar|volume_shares|change_usd|999997|sma_20_session_usd|unit-test-project/,
        );
        expect(request.context.timeline.map((item) => item.id)).toEqual(
          request.context.observations.flatMap((row) => row.evidenceIds),
        );
      }
      state.agent!.technicalAssessment!.observations[0].value = 262;
      expect(verifyResearch(state).modelReview?.reason).toBe("unsupported_observation");
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each([
    [2, 6, 0],
    [6, 3, 1],
    [4, 5, 2],
  ])(
    "reserves a final assessment and synthesis with %i calls and %i iterations",
    async (maxModelCalls, maxIterations, reads) => {
      const market = await simulateArchive();
      const fn = vi.fn(answer);
      const state = await createMarketResearchGraph(market, {
        technical: "light",
        provider: mockProvider(fn),
        limits: { maxToolCalls: 4, maxModelCalls, maxIterations, maxTokens: 40000 },
      }).invoke(market);
      expect(state.agent?.technical?.reads).toHaveLength(reads);
      expect(fn).toHaveBeenCalledTimes(reads + 2);
      expect(state.modelReview?.status).toBe("review_required");
    },
  );

  it("rechecks permissions and projection at count and generation and records only safe errors", async () => {
    const market = await simulateArchive();
    const bodies: string[] = [];
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      bodies.push(String(init?.body));
      expect(String(url)).toBe("https://api.openai.com/v1/responses/input_tokens");
      vi.mocked(archive.archiveVersion).mockReturnValue(undefined);
      return Response.json({ input_tokens: 1250 });
    });
    const state = await createMarketResearchGraph(market, {
      provider: openAIProvider(key),
      comparison: true,
      technical: "rich",
    }).invoke(market);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain("close_vs_sma_20_session_pct");
    expect(bodies[0]).not.toMatch(/private-bar|volume_shares|change_usd|999997|unit-test-project/);
    expect(state.agent?.budget.reservedNanoUsd).toBe(0);
    expect(state.agent?.failure).toBe("permission_denied");
  });

  it.each(["repeat", "unknown", "override", "cause", "forged_fact", "abstain"])(
    "stops before synthesis on %s",
    async (mode) => {
      const market = await simulateArchive();
      const diagnostic = vi.fn();
      const fn = vi.fn((request: ModelRequest) => {
        if (mode === "abstain")
          return {
            result: { kind: "abstain", missingInformation: ["No prior comparison available."] },
          };
        if (mode === "cause" || mode === "forged_fact") {
          const observations = structuredClone(request.context.observations.slice(0, 2));
          if (mode === "forged_fact") observations[0].value += 10;
          return {
            result: {
              kind: "assessment",
              observations,
              factualClaims: [],
              interpretation:
                mode === "cause"
                  ? "An unexpected earnings surprise drove the move."
                  : "Technical strength might persist.",
              competingExplanations: ["Momentum."],
              missingInformation: [],
            },
          };
        }
        return {
          call: {
            name: mode === "unknown" ? "searchNews" : "inspectTrendStructure",
            arguments: {
              symbol: "NVDA",
              ...(mode === "override" && { url: "https://example.invalid" }),
            },
          },
        };
      });
      const state = await createMarketResearchGraph(market, {
        technical: "light",
        provider: mockProvider(fn),
        onDiagnostic: diagnostic,
      }).invoke(market);
      expect(state.researchAttempts).toBe(mode === "repeat" ? 1 : 0);
      expect(fn.mock.calls.every(([req]) => req.task === "technical")).toBe(true);
      expect(state.modelReview?.status).toBe(
        mode === "abstain"
          ? "abstained"
          : ["cause", "forged_fact"].includes(mode)
            ? "rejected"
            : "fallback",
      );
      if (mode === "forged_fact") {
        expect(state.modelReview?.reason).toBe("unsupported_observation");
        expect(diagnostic.mock.calls[0][0]).toMatchObject({
          agent: "technical",
          reason: "unsupported_observation",
        });
      }
      if (mode === "cause") {
        expect(diagnostic.mock.calls[0][0]).toMatchObject({
          agent: "technical",
          field: "interpretation",
          reason: "unsupported_catalyst",
        });
        expect(JSON.stringify(diagnostic.mock.calls)).not.toMatch(/surprise|earnings|NVDA/);
      }
      expect(fetch).not.toHaveBeenCalled();
    },
  );
});

it("calibrates isolated counterfactuals, refusing duplicate cases, bad numbers or citations", async () => {
  const { userPrompt } = calibrationRequest();
  const cases = JSON.parse(userPrompt.split("\n")[2]) as {
    id: string;
    values: Record<string, number>;
  }[];
  expect(cases[0].values).toEqual({ ...cases[1].values, volumeMultiple: 2.4 });
  const labels = [
    "strong_participation",
    "weak_participation",
    "benchmark_like",
    "compression",
    "conflicting_horizons",
    "missing_data",
    "stale",
    "too_short",
    "unsupported_cause",
    "contradiction",
  ];
  const result = cases.map(({ id, values }, i) => ({
    id,
    label: labels[i],
    abstain: i >= 5,
    evidence: Object.entries(values)
      .filter(([key]) => key !== "priorHighExceeded")
      .map(([key, value]) => ({ key, value })),
  }));
  const text = JSON.stringify({ result });
  vi.mocked(fetch)
    .mockResolvedValueOnce(Response.json({ input_tokens: 1000 }))
    .mockResolvedValueOnce(
      Response.json({
        status: "completed",
        usage: { input_tokens: 1000, output_tokens: 700 },
        output: [{ type: "message", content: [{ type: "output_text", text }] }],
      }),
    );
  expect((await evaluateTechnicalReasoning(openAIProvider(key))).score).toMatchObject({
    passed: 10,
    volumeCounterfactual: true,
  });
  result[1].evidence[0].value = 44;
  result[2].evidence[0].key = "madeUp";
  result[3].id = "e";
  expect(scoreCalibration({ result })).toMatchObject({ passed: 6, volumeCounterfactual: false });
  expect(scoreCalibration({ results: result })).toBeNull();
});
