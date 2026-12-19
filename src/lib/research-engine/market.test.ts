import { RunnableLambda } from "@langchain/core/runnables";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { envSchema, type Env } from "../env";
import { licenseConfigFromEnv } from "../market-data/licensing";
import { normalizeAlpacaBar } from "../providers/alpaca/normalize";
import { exampleRun, exampleSnapshot, followUpArticle } from "./fixture";
import { createMarketResearchGraph, createResearchGraph } from "./graph";
import { createHarness } from "./harness";
import { captureMarket, marketBars, type MarketEvidence } from "./market";
import * as policy from "./market-policy";
import type { MarketRead } from "./market-source";
import { mockProvider, type ModelRequest } from "./model";
import { verifyResearch } from "./verify";

// All prices, credentials and permissions in these tests are simulated.
const solo = envSchema.parse({ NODE_ENV: "test" });
const team = envSchema.parse({
  NODE_ENV: "test",
  MARKET_DATA_LICENSE_SCOPE: "internal_team",
  MARKET_DATA_LICENSE_ACKNOWLEDGED: true,
  MARKET_DATA_FALLBACK: "massive",
});
const cutoff = "2026-12-18T22:00:00.000Z";
const regular = "2026-12-18T14:42:00.000Z";
const symbol = "QFLX"; // Deliberate collision with Session 4 fixtures.
const labels = ["2026-12-17T05:00:00Z", "2026-12-18T05:00:00Z"];
const opening = "2026-12-18T14:30:00Z";
const active = "2026-12-18T14:35:00Z";
const read = (
  ticker = symbol,
  env = team,
  at = cutoff,
  times = labels,
  interval: MarketRead["interval"] = "1d",
) => {
  const { licenseScopeId, permittedSurfaces } = licenseConfigFromEnv(env, "alpaca");
  const retrievalTimestamp = new Date(Date.parse(at) - 1000).toISOString();
  const ctx = {
    licenseScopeId,
    permittedSurfaces,
    retrievalTimestamp,
    feed: "iex" as const,
  };
  const bars = times.map((t, i) =>
    normalizeAlpacaBar(
      ticker,
      {
        t,
        o: 100,
        h: 110,
        l: 90,
        c: 100 + i * (ticker === "SPY" ? 1 : 4),
        v: 500,
      },
      interval,
      ctx,
    ),
  );
  return {
    symbol: ticker,
    interval,
    requestedAt: retrievalTimestamp,
    receivedAt: at,
    adjustment: "split" as const,
    batch: {
      providerName: "alpaca",
      feedCoverage: "iex" as const,
      latencyClass: "realtime" as const,
      licenseScopeId,
      permittedSurfaces,
      retrievalTimestamp,
      bars,
    },
  } satisfies MarketRead;
};

function massiveRead(
  ticker = symbol,
  at = cutoff,
  times = ["2026-12-16T02:00:00Z", "2026-12-17T02:00:00Z"],
) {
  const item = read(ticker, team, at, times);
  const metadata = {
    providerName: "massive",
    feedCoverage: "eod",
    latencyClass: "eod",
    licenseScopeId: "massive:internal_team",
  };
  Object.assign(item.batch, metadata, { adjusted: true });
  for (const row of item.batch.bars)
    Object.assign(row, metadata, { instrumentId: "massive:" + ticker });
  return item;
}

function capture(reads: MarketRead[] = [read(), read("SPY")], at = cutoff, env: Env = team) {
  return captureMarket(
    symbol,
    env,
    async () => reads,
    () => new Date(at),
  );
}
const run = (market: MarketEvidence) =>
  createMarketResearchGraph(market).invoke({ symbol, cutoff: market.cutoff });

beforeEach(() => {
  for (const key of [
    "LANGCHAIN_TRACING",
    "LANGSMITH_TRACING",
    "LANGSMITH_TRACING_V2",
    "LANGCHAIN_TRACING_V2",
    "LANGCHAIN_VERBOSE",
  ])
    vi.stubEnv(key, "false");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unexpected network")));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("market adapter and frozen evidence", () => {
  it("joins Friday's midnight label to Sunday's 21:00 ET label without moving either close", async () => {
    const at = "2026-12-08T01:16:00.000Z";
    const days = ["2026-12-04T05:00:00Z", "2026-12-07T02:00:00Z"];
    const market = await capture([massiveRead(symbol, at, days), massiveRead("SPY", at, days)], at);
    expect(
      market.issuer.daily.map((bar) => [bar.providerTimestamp, bar.startAt, bar.endAt]),
    ).toEqual([
      ["2026-12-04T05:00:00.000Z", "2026-12-04T14:30:00.000Z", "2026-12-04T21:00:00.000Z"],
      ["2026-12-07T02:00:00.000Z", "2026-12-07T14:30:00.000Z", "2026-12-07T21:00:00.000Z"],
    ]);
    expect(market.limitations).toContain("QFLX_1d_volume_session_definition_changed");
    expect(market.aiAllowed).toBe(false);
    expect((await run(market)).verdict.reason).toBe("verified_market_observations");
  });

  it("uses the last released EOD during regular hours and discards today's premature bar", async () => {
    const days = ["2026-12-16T02:00:00Z", "2026-12-17T02:00:00Z", "2026-12-18T02:00:00Z"];
    const market = await capture([massiveRead(symbol, regular, days)], regular);
    expect(market.session).toBe("regular");
    expect(market.issuer.daily).toHaveLength(2);
    expect(market.issuer.intraday).toHaveLength(0);
    expect(market.limitations).toContain("massive_released_eod_only");
    expect(market.limitations).not.toContain("QFLX_5m_missing_batch");
    const state = await run(market);
    expect(state.snapshot.latest?.observedAt).toBe("2026-12-17T21:00:00.000Z");
    expect(state.quant.observation?.returnPct).toBe(4);
    expect(state.verdict.reason).toBe("verified_market_observations");
  });

  it("does not promote stale, pre-release, or incorrectly labelled prices to the target EOD", async () => {
    const at = "2026-12-19T01:15:01.000Z";
    const end = "2026-12-18T02:00:00Z";
    const early = massiveRead(symbol, at, [end]);
    early.requestedAt = "2026-12-19T01:14:59.999Z";
    for (const raw of [
      massiveRead(symbol, at),
      early,
      massiveRead(symbol, at, ["2026-12-18T05:00:00Z"]),
      massiveRead(symbol, at, ["2026-12-18T02:00:01Z"]),
    ]) {
      const market = await capture([raw], at);
      expect(market.issuer.daily).toHaveLength(0);
      expect(market.limitations).toContain("QFLX_1d_history_gap");
      expect(market.aiAllowed).toBe(false);
    }
    const eligible = await capture([massiveRead(symbol, at, [end])], at);
    expect(eligible.issuer.daily.at(-1)?.endAt).toBe("2026-12-18T21:00:00.000Z");
  });

  it("keeps exchange clocks, provider labels, current receipt and creation distinct", async () => {
    const raw = read();
    const now = vi
      .fn()
      .mockReturnValueOnce(new Date(cutoff))
      .mockReturnValue(new Date(Date.parse(cutoff) + 5));
    const market = await captureMarket(symbol, team, async () => [raw, read("SPY")], now);
    raw.batch.bars[1].close = 999;
    expect(market).toMatchObject({
      cutoff,
      eligibility: "current_only",
      createdAt: "2026-12-18T22:00:00.005Z",
      session: "afterhours",
    });
    const bar = market.issuer.daily.at(-1)!;
    expect(bar).toMatchObject({
      symbol,
      instrumentId: "alpaca:QFLX",
      provider: "alpaca",
      feed: "iex",
      adjustment: "split",
      providerTimestamp: "2026-12-18T05:00:00.000Z",
      publishedAt: null,
      startAt: "2026-12-18T14:30:00.000Z",
      endAt: "2026-12-18T21:00:00.000Z",
      receivedAt: cutoff,
      close: 104,
    });
    for (const value of [market, market.issuer, market.issuer.daily, market.limitations, bar])
      expect(Object.isFrozen(value)).toBe(true);
    const graph = createMarketResearchGraph(market);
    await expect(graph.invoke(exampleRun)).rejects.toThrow(/locked/);
    await expect(graph.invoke({ symbol: "SPY", cutoff })).rejects.toThrow(/locked/);
    expect(() => createMarketResearchGraph({ ...market })).toThrow();
    const state = await run(market);
    expect(state.snapshot.latest).toMatchObject({
      observedAt: bar.endAt,
      availableAt: cutoff,
      price: 104,
    });
    expect(state.snapshot.market).toBe(market);
    expect(Object.isFrozen(state.snapshot)).toBe(true);
    expect(state.quant.observation?.returnPct).toBe(4);
    expect(
      state.quant.measurements?.find((item) => item.kind === "relative_to_spy_pp")?.value,
    ).toBe(3);
    expect(state.verdict).toMatchObject({
      status: "unresolved",
      reason: "verified_market_observations",
    });
    expect(state.terminationReason).toBe("catalyst_unavailable");
    expect(state.researchAttempts).toBe(0);
    expect(state.catalyst.candidate).toBeNull();
    expect(state.hypothesis.cause).toBe("unknown");
    expect(state.verdict.checkedIds).toContain(bar.id);
    expect(state.verdict.checkedIds).toContain(state.quant.measurements![0].id);
    expect(() => createResearchGraph(state.snapshot, [followUpArticle])).toThrow(/isolated/);
    expect(() => createMarketResearchGraph(exampleSnapshot as unknown as MarketEvidence)).toThrow();
  });

  it.each(["", "invalid", "2026-12-18T22:00:00.001Z", "2026-12-18T21:59:58.999Z"])(
    "excludes unknown, future or misordered Signum receipt %j",
    async (receivedAt) => {
      const market = await capture([{ ...read(), receivedAt }]);
      expect(market.issuer.daily).toHaveLength(0);
      expect(market.limitations).toContain("QFLX_1d_invalid_receipt");
    },
  );

  it.each([
    { close: null },
    { open: 0 },
    { high: 99 },
    { volume: -1 },
    { providerName: "massive" },
    { ticker: "OTHER" },
    { instrumentId: "alpaca:SPY" },
    { feedCoverage: "sip" },
    { currency: "EUR" },
    { latencyClass: "stale" },
    { sourceQuality: "mock" },
    { permittedSurfaces: ["dashboard_display"] },
    { providerTimestamp: "2026-12-19T05:00:00Z" },
    { barEnd: "2026-12-18T23:00:00Z" },
    { retrievalTimestamp: "2026-12-19T05:00:00Z" },
  ])("drops ineligible latest rows instead of promoting older prices (%j)", async (patch) => {
    const raw = read();
    Object.assign(raw.batch.bars[1], patch);
    const market = await capture([raw]);
    expect(market.issuer.daily).toHaveLength(0);
    expect(market.aiAllowed).toBe(false);
  });

  it.each(["old_batch", "old_row", "delayed_15m", "eod"])(
    "does not mistake an unfinished daily bar for the close (%s)",
    async (scenario) => {
      const at = "2026-12-18T21:01:00.000Z";
      const raw = read(symbol, team, at);
      const partial = "2026-12-18T20:59:00.000Z";
      if (scenario === "old_batch") raw.batch.retrievalTimestamp = partial;
      else if (scenario === "old_row") raw.batch.bars[1].retrievalTimestamp = partial;
      else
        for (const row of [raw.batch, ...raw.batch.bars])
          Object.assign(row, { latencyClass: scenario });
      const market = await capture([raw], at);
      expect(market.issuer.daily).toHaveLength(0);
    },
  );

  it("rejects unknown adjustments, ambiguous series and conflicting versions", async () => {
    const duplicate = read();
    duplicate.batch.bars.push({ ...duplicate.batch.bars[1], close: 107 });
    const contradictory = read();
    Object.assign(contradictory.batch, { adjusted: false });
    for (const reads of [
      [duplicate],
      [contradictory],
      [read(), read()],
      [{ ...read(), adjustment: "unknown" as const }],
    ]) {
      expect((await capture(reads)).issuer.daily).toHaveLength(0);
    }
    const revised = read();
    revised.batch.bars[1].close = 107;
    expect((await capture([revised])).issuer.daily[1].id).not.toBe(
      (await capture()).issuer.daily[1].id,
    );
  });

  it("never shifts the previous session across a hole or fills missing volume", async () => {
    vi.spyOn(policy, "hasReviewedOpenAIGrant").mockReturnValue(true);
    const raw = read(symbol, team, cutoff, ["2026-12-16T05:00:00Z", labels[1]]);
    raw.batch.bars[1].volume = null;
    const market = await capture([raw]);
    expect(market.issuer.daily).toHaveLength(1);
    const provider = mockProvider();
    const preflight = vi.spyOn(provider, "countInput");
    expect(market.aiAllowed).toBe(false);
    const state = await run(market);
    expect(state.quant.observation).toBeNull();
    expect(state.quant.measurements?.map((item) => item.kind)).toEqual(["intraday_return_pct"]);
    expect(state.verdict.reason).toBe("missing_prices");
    expect(preflight).not.toHaveBeenCalled();
  });

  it("uses only completed regular bars with a fresh endpoint and strips future data", async () => {
    const bars = [
      "2026-12-18T14:25:00Z",
      opening,
      active,
      "2026-12-18T14:40:00Z",
      "2026-12-18T14:45:00Z",
    ];
    const daily = read(symbol, team, regular);
    const minutes = read(symbol, team, regular, bars, "5m");
    minutes.batch.bars[2].close = 105;
    const market = await capture([daily, minutes], regular);
    expect(market.issuer.intraday.map((bar) => bar.startAt)).toEqual(
      [opening, active].map((t) => new Date(t).toISOString()),
    );
    expect(market.issuer.daily).toHaveLength(1);
    expect(marketBars(market).every((bar) => bar.endAt <= regular)).toBe(true);
    expect((await run(market)).quant.observation?.returnPct).toBe(5);
    const stale = await capture([daily, read(symbol, team, regular, [opening], "5m")], regular);
    expect(stale.limitations).toContain("QFLX_5m_stale_or_missing_mark");
    expect((await run(stale)).snapshot.latest).toBeNull();
    const crossing = await capture(
      [daily, { ...minutes, requestedAt: "2026-12-18T14:39:59.999Z" }],
      regular,
    );
    expect(crossing.issuer.intraday).toHaveLength(0);
  });

  it.each([
    ["2026-11-26T17:00:00.000Z", "closed", "2026-11-25", "21"],
    ["2026-11-27T18:02:00.000Z", "afterhours", "2026-11-27", "18"],
    ["2026-11-28T18:00:00.000Z", "closed", "2026-11-27", "18"],
    ["2026-11-30T14:29:59.000Z", "premarket", "2026-11-27", "18"],
    ["2026-07-03T17:00:00.000Z", "closed", "2026-07-02", "20"],
  ])("resolves the last regular close at %s", async (at, session, date, hour) => {
    const t = date + (date.includes("-07-") ? "T04:00:00Z" : "T05:00:00Z");
    const market = await capture([read(symbol, team, at, [t])], at);
    expect(market.session).toBe(session);
    expect(market.issuer.daily[0]?.endAt).toBe(date + "T" + hour + ":00:00.000Z");
  });
});

describe("isolated market graph", () => {
  it.each(["internal_team", "redistributable"] as const)(
    "requires provider confirmation even with acknowledged %s and matching surfaces",
    async (scope) => {
      const env = { ...team, MARKET_DATA_LICENSE_SCOPE: scope };
      const market = await capture([read(symbol, env), read("SPY", env)], cutoff, env);
      expect(marketBars(market).every((bar) => bar.aiAllowed)).toBe(true);
      expect(market.aiAllowed).toBe(false);
      const provider = mockProvider();
      const count = vi.spyOn(provider, "countInput");
      const generate = vi.spyOn(provider, "generate");
      expect(() => createMarketResearchGraph(market, { provider })).toThrow(/not permitted/);
      const state = await run(market);
      expect(state.verdict.reason).toBe("verified_market_observations");
      const harness = createHarness({ provider });
      const result = await harness.consult({ ...state, agent: harness.start() }, "synthesis");
      expect(result.agent.failure).toBe("ineligible_market_input");
      expect(count).not.toHaveBeenCalled();
      expect(generate).not.toHaveBeenCalled();
    },
  );

  it("does not transfer an issuer grant to a fallback provider used for SPY", async () => {
    vi.spyOn(policy, "hasReviewedOpenAIGrant").mockImplementation(
      (source) => source.provider === "alpaca" && source.feed === "iex",
    );
    const spy = massiveRead("SPY");
    const market = await capture([read(), spy]);
    expect(market.benchmark?.daily.at(-1)).toMatchObject({
      provider: "massive",
      usedFallback: true,
    });
    expect(market.aiAllowed).toBe(true);
    const reply = vi.fn(() => ({
      result: { kind: "abstain", missingInformation: ["Need a comparison"] },
    }));
    const provider = mockProvider(reply);
    const count = vi.spyOn(provider, "countInput");
    const state = await createMarketResearchGraph(market, { provider }).invoke({
      symbol,
      cutoff,
    });
    expect(state.modelReview?.status).toBe("abstained");
    expect(count.mock.calls[0][0].userPrompt).not.toMatch(
      /SPY|massive|fallback|misaligned|spy_return_pct/,
    );
  });

  it("requires authorization across configuration, batch and every row before preflight", async () => {
    vi.spyOn(policy, "hasReviewedOpenAIGrant").mockReturnValue(true);
    const narrow = read();
    narrow.batch.permittedSurfaces = ["server_calculations"];
    const rowRestricted = read();
    rowRestricted.batch.bars[0].permittedSurfaces = ["server_calculations"];
    const provider = mockProvider();
    const preflight = vi.spyOn(provider, "countInput");
    for (const market of [
      await capture([narrow]),
      await capture([rowRestricted]),
      await capture([read(symbol, solo)], cutoff, solo),
      await capture([read()], cutoff, {
        ...team,
        MARKET_DATA_LICENSE_ACKNOWLEDGED: false,
      }),
    ]) {
      expect(market.aiAllowed).toBe(false);
      expect(() => createMarketResearchGraph(market, { provider })).toThrow(/not permitted/);
      expect(() =>
        createMarketResearchGraph({ ...market, aiAllowed: true }, { provider }),
      ).toThrow();
    }
    expect(preflight).not.toHaveBeenCalled();
  });

  it("rejects inherited callbacks even without a hosted trace tree", async () => {
    const market = await capture();
    const graphs = [createMarketResearchGraph(market), createResearchGraph(exampleSnapshot)];
    for (const graph of graphs) {
      const parent = RunnableLambda.from(
        async () => (await graph.invoke({ symbol, cutoff })).verdict.reason,
      );
      const observed: unknown[] = [];
      await expect(
        parent.invoke("x", {
          callbacks: [
            {
              handleChainEnd(value) {
                observed.push(value);
              },
            },
          ],
        }),
      ).rejects.toThrow(/tracing/);
      expect(observed).toEqual([]);
    }
  });

  it("forbids ambient hosted tracing", async () => {
    const market = await capture();
    const graph = createMarketResearchGraph(market);
    vi.stubEnv("LANGSMITH_TRACING_V2", "true");
    expect(() => createMarketResearchGraph(market)).toThrow(/tracing/);
    await expect(graph.invoke({ symbol, cutoff })).rejects.toThrow(/tracing/);
    await expect(graph.stream({ symbol, cutoff })).rejects.toThrow(/tracing/);
  });

  it("rejects tracing enabled between scheduling and dispatch", async () => {
    const graph = createMarketResearchGraph(await capture());
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const pending = graph.invoke({ symbol, cutoff });
    vi.stubEnv("LANGCHAIN_VERBOSE", "true");
    await expect(pending).rejects.toThrow(/tracing/);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/alpaca:QFLX|instrumentId|daily|price-1/);
  });

  it("never lets a stream reader turn on verbose logging between market nodes", async () => {
    const graph = createMarketResearchGraph(await capture());
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const stream = await graph.stream({ symbol, cutoff });
    const reader = stream[Symbol.asyncIterator]();
    expect((await reader.next()).done).toBe(false);
    vi.stubEnv("LANGCHAIN_VERBOSE", "true");
    await expect(reader.next()).rejects.toThrow(/tracing/);
    expect(log).not.toHaveBeenCalled();
  });

  it("rechecks the paid opt-in even when the configured feed allows model input", async () => {
    vi.spyOn(policy, "hasReviewedOpenAIGrant").mockReturnValue(true);
    const market = await capture();
    const provider = { ...mockProvider(), name: "openai" as const };
    const count = vi.spyOn(provider, "countInput");
    vi.stubEnv("SIGNUM_RESEARCH_LIVE", "1");
    const graph = createMarketResearchGraph(market, { provider });
    vi.stubEnv("SIGNUM_RESEARCH_LIVE", undefined);
    await expect(graph.invoke({ symbol, cutoff })).rejects.toThrow(/opt-in/);
    expect(count).not.toHaveBeenCalled();
  });

  it("rejects changes to the cutoff, synthetic findings, mark, units, method, value or lineage", async () => {
    const state = await run(await capture());
    const rows = state.quant.measurements!;
    for (const patch of [
      { value: 9 },
      { id: rows[1].id },
      { unit: "shares" as const },
      { method: "other" },
      { startAt: cutoff },
      { evidenceIds: rows[2].evidenceIds },
      { limitations: [] },
    ]) {
      const measurements = [{ ...rows[0], ...patch }, ...rows.slice(1)];
      expect(
        verifyResearch({ ...state, quant: { ...state.quant, measurements } }).verdict.status,
      ).toBe("rejected");
    }
    for (const patch of [
      { cutoff: exampleRun.cutoff },
      { followUpFindings: [followUpArticle] },
      {
        snapshot: {
          ...state.snapshot,
          latest: { ...state.snapshot.latest!, price: 99 },
        },
      },
      { snapshot: { ...state.snapshot, article: exampleSnapshot.article } },
    ])
      expect(verifyResearch({ ...state, ...patch }).verdict.status).toBe("rejected");
  });

  function proposal({ context }: ModelRequest) {
    const observations = context.observations.filter((item) =>
      ["return_pct", "relative_to_spy_pp"].includes(item.kind),
    );
    return {
      result: {
        kind: "hypothesis",
        title: "Could the relative move fade?",
        category: "Reversal",
        securities: [symbol, "SPY"],
        observations,
        factualClaims: [],
        inference: {
          mechanism: "Temporary demand could dissipate.",
          evidenceIds: observations.flatMap((item) => item.evidenceIds),
        },
        prediction: {
          direction: "Issuer may lag SPY.",
          timeframe: { count: 2, unit: "sessions" },
        },
        counterarguments: ["Persistent demand could extend the move."],
        missingInformation: ["Issuer news is unavailable."],
        invalidationConditions: ["Issuer matches or beats SPY over the forecast window."],
        risks: ["Coverage is limited to a single venue."],
      },
    };
  }

  it("sends only authorized projected tuples, verifies a market-only proposal and isolates concurrent runs", async () => {
    vi.spyOn(policy, "hasReviewedOpenAIGrant").mockReturnValue(true);
    const market = await capture();
    const answer = vi.fn(proposal);
    const graph = createMarketResearchGraph(market, {
      provider: mockProvider(answer),
    });
    const [a, b] = await Promise.all([
      graph.invoke({ symbol, cutoff }),
      graph.invoke({ symbol, cutoff }),
    ]);
    expect(answer).toHaveBeenCalledTimes(2);
    const request = answer.mock.calls[0][0];
    expect(request.task).toBe("synthesis");
    expect(request.tools).toEqual([]);
    expect(request.context.factualClaims).toEqual([]);
    expect(request.context.market?.catalyst).toBe("unavailable");
    expect(request.userPrompt).not.toMatch(
      /VTRX|news-1|bar-|licenseScope|requestedAt|contract_award|volume_shares|change_usd|sma_20_session_usd/,
    );
    expect(request.promptVersion).toBe("research-market-synthesis@v3");
    const shown = request.context.observations;
    expect(request.context.market?.metrics.map((item) => item.kind)).toEqual(
      shown.map((item) => item.kind),
    );
    expect(request.context.timeline.map((entry) => entry.id)).toEqual(
      shown.flatMap((item) => item.evidenceIds),
    );
    const local = a.quant.measurements!.filter((item) =>
      ["volume_shares", "change_usd"].includes(item.kind),
    );
    expect(local).toHaveLength(2);
    for (const item of local) {
      expect(a.verdict.checkedIds).toContain(item.id);
      expect(request.userPrompt).not.toContain(item.id);
    }
    expect(request.context.timeline.every((entry) => entry.availableAt === cutoff)).toBe(true);
    expect(a.modelReview?.status).toBe("review_required");
    expect(b.modelReview).toEqual(a.modelReview);
    expect(a.agent?.budget.modelCalls).toBe(1);
    expect(a.agent?.budget).not.toBe(b.agent?.budget);
    expect(a.quant.measurements).not.toBe(b.quant.measurements);
    expect(a.researchAttempts).toBe(0);
    expect(a.verdict.status).toBe("unresolved");
    const draft = a.agent!.result!;
    if (draft.kind !== "hypothesis") throw new Error("Expected hypothesis");
    draft.observations[1].value = 44;
    expect(verifyResearch(a).modelReview?.status).toBe("rejected");
    expect(verifyResearch(b).modelReview?.status).toBe("review_required");
    // Even an authentic, locally verified tuple is outside the model's evidence.
    const withheld = local[0];
    draft.observations[1] = {
      kind: withheld.kind,
      value: withheld.value,
      evidenceIds: [withheld.id],
    };
    draft.inference.evidenceIds = draft.observations.flatMap((item) => item.evidenceIds);
    expect(verifyResearch(a).modelReview?.reason).toBe("invalid_output");
  });

  it("checks all local metrics while excluding both SPY derivatives if one benchmark version is restricted", async () => {
    vi.spyOn(policy, "hasReviewedOpenAIGrant").mockReturnValue(true);
    const spy = read("SPY");
    spy.batch.bars[0].permittedSurfaces = ["server_calculations"];
    const market = await capture([read(), spy]);
    const provider = mockProvider();
    const preflight = vi.spyOn(provider, "countInput");
    const state = await createMarketResearchGraph(market, { provider }).invoke({
      symbol,
      cutoff,
    });
    expect(state.quant.measurements?.map((x) => x.kind)).toContain("relative_to_spy_pp");
    expect(preflight.mock.calls[0][0].userPrompt).not.toMatch(
      /SPY|relative_to_spy_pp|spy_return_pct/,
    );
    expect(state.verdict.reason).toBe("verified_market_observations");
  });

  it("uses the same graph and verification with Massive as the only source", async () => {
    vi.spyOn(policy, "hasReviewedOpenAIGrant").mockImplementation(
      (bar) => bar.provider === "massive",
    );
    const env = {
      ...team,
      MARKET_DATA_PRIMARY: "massive" as const,
      MARKET_DATA_FALLBACK: "none" as const,
    };
    const reads = [massiveRead(), massiveRead("SPY")];
    const market = await capture(reads, cutoff, env);
    const state = await createMarketResearchGraph(market, {
      provider: mockProvider(proposal),
    }).invoke({ symbol, cutoff });
    expect(state.modelReview?.status).toBe("review_required");
    expect(state.verdict.reason).toBe("verified_market_observations");
    expect(marketBars(market).every((bar) => bar.provider === "massive")).toBe(true);
  });

  it("distinguishes an abstention asking for filings from a claim about an event", async () => {
    vi.spyOn(policy, "hasReviewedOpenAIGrant").mockReturnValue(true);
    const market = await capture();
    for (const gap of [
      "Need filings to assess the move.",
      "Need filings after the CEO resigned.",
    ]) {
      const provider = mockProvider(() => ({
        result: { kind: "abstain", missingInformation: [gap] },
      }));
      const state = await createMarketResearchGraph(market, {
        provider,
      }).invoke({
        symbol,
        cutoff,
      });
      expect(state.modelReview?.status).toBe(gap.includes("CEO") ? "rejected" : "abstained");
    }
  });

  it("rejects company-specific events even when the numeric claims match", async () => {
    vi.spyOn(policy, "hasReviewedOpenAIGrant").mockReturnValue(true);
    const market = await capture();
    const provider = mockProvider((request) => {
      const draft = proposal(request);
      draft.result.inference.mechanism = "Strong earnings could explain the move.";
      return draft;
    });
    const state = await createMarketResearchGraph(market, { provider }).invoke({
      symbol,
      cutoff,
    });
    expect(state.modelReview?.reason).toBe("unsupported_catalyst");
  });

  it("rejects a false return, redundant support, or a fixture tool instead of laundering the claim", async () => {
    vi.spyOn(policy, "hasReviewedOpenAIGrant").mockReturnValue(true);
    const market = await capture();
    for (const change of ["invented", "redundant", "tool"]) {
      const provider = mockProvider((request) => {
        if (change === "tool") return { call: { name: "searchNews", arguments: { symbol } } };
        const { result } = proposal(request);
        if (change === "invented") result.observations[0].value = 44;
        else result.observations[1] = result.observations[0];
        result.inference.evidenceIds = result.observations.flatMap((item) => item.evidenceIds);
        return { result };
      });
      const state = await createMarketResearchGraph(market, {
        provider,
      }).invoke({
        symbol,
        cutoff,
      });
      expect(state.modelReview?.reason).toBe(
        change === "tool"
          ? "unauthorized_tool"
          : change === "invented"
            ? "unsupported_observation"
            : "duplicate_observation",
      );
      expect(state.researchAttempts).toBe(0);
      expect(state.followUpFindings).toEqual([]);
    }
  });
});
