import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exampleRun, exampleSnapshot } from "./fixture";
import { createResearchGraph } from "./graph";
import * as nodes from "./nodes";
import { ResearchState, type Research, type Snapshot } from "./state";
import { traceEvent } from "./trace";
import { verify } from "./verify";

const { article, latest, previousClose } = exampleSnapshot;
const late = "2026-12-18T14:35:00.001Z";
const observation = { returnPct: 4, evidenceIds: ["close-1", "price-1"] };
const candidate = { event: "contract_award", evidenceId: "news-1" };

function run(changes: Partial<Snapshot> = {}) {
  return createResearchGraph({ ...exampleSnapshot, ...changes }).invoke(exampleRun);
}

beforeEach(() => {
  vi.stubEnv("LANGSMITH_TRACING", "false");
  vi.stubEnv("LANGCHAIN_TRACING_V2", "false");
  vi.stubEnv("LANGCHAIN_TRACING", undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("parallel research", () => {
  it.each(["Quant", "Catalyst"] as const)("joins once when %s finishes first", async (first) => {
    const second = first === "Quant" ? "Catalyst" : "Quant";
    const started = {
      Quant: Promise.withResolvers<void>(),
      Catalyst: Promise.withResolvers<void>(),
    };
    const release = {
      Quant: Promise.withResolvers<void>(),
      Catalyst: Promise.withResolvers<void>(),
    };
    const { quant, catalyst } = nodes;
    vi.spyOn(nodes, "quant").mockImplementation(async (state) => {
      started.Quant.resolve();
      await release.Quant.promise;
      return quant(state);
    });
    vi.spyOn(nodes, "catalyst").mockImplementation(async (state) => {
      started.Catalyst.resolve();
      await release.Catalyst.promise;
      return catalyst(state);
    });
    const synthesis = vi.spyOn(nodes, "synthesize");
    const graph = createResearchGraph(exampleSnapshot);
    const updates = await graph.stream(exampleRun, { streamMode: "updates" });
    const steps = updates[Symbol.asyncIterator]();
    expect((await steps.next()).value).toHaveProperty("LoadSnapshot");

    // A serial graph cannot reach this point. Neither branch can finish yet.
    await Promise.all([started.Quant.promise, started.Catalyst.promise]);
    expect(synthesis).not.toHaveBeenCalled();
    release[first].resolve();
    // Wait for LangGraph itself to publish the first write before opening the other gate.
    expect((await steps.next()).value).toHaveProperty(first);
    expect(synthesis).not.toHaveBeenCalled();
    release[second].resolve();
    expect((await steps.next()).value).toHaveProperty(second);
    expect((await steps.next()).value).toMatchObject({
      Synthesis: {
        hypothesis: {
          observation,
          candidate,
          inference: "possible_positive_reaction",
          cause: "unknown",
        },
      },
    });
    expect((await steps.next()).value).toMatchObject({
      Verify: { verdict: { status: "supported" } },
    });
    expect((await steps.next()).done).toBe(true);
    expect(synthesis).toHaveBeenCalledTimes(1);
    expect(synthesis.mock.calls[0][0]).toMatchObject({
      quant: { observation },
      catalyst: { candidate },
    });
  });

  it("keeps only eligible state and starts each invocation fresh", async () => {
    const fetch = vi.fn().mockRejectedValue(new Error("Unexpected network call"));
    vi.stubGlobal("fetch", fetch);
    const graph = createResearchGraph(exampleSnapshot);
    const result = await graph.invoke(exampleRun);
    expect(result).toEqual({
      ...exampleRun,
      snapshot: exampleSnapshot,
      quant: { observation },
      catalyst: { candidate },
      hypothesis: {
        observation,
        candidate,
        inference: "possible_positive_reaction",
        cause: "unknown",
      },
      verdict: {
        status: "supported",
        reason: "plausible_reaction",
        checkedIds: ["close-1", "price-1", "news-1"],
      },
    });
    const earlier = await graph.invoke({ ...exampleRun, cutoff: previousClose.availableAt });
    expect(earlier.snapshot).toEqual({ previousClose, latest: null, article: null });
    expect(earlier.verdict.status).toBe("unresolved");
    expect(await graph.invoke(exampleRun)).toEqual(result);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("emits only node names, eligible IDs and status", async () => {
    const graph = createResearchGraph({
      ...exampleSnapshot,
      article: { ...article, availableAt: late },
    });
    const trace = [];
    for await (const step of await graph.stream(exampleRun, { streamMode: "updates" })) {
      for (const [node, update] of Object.entries(step)) trace.push(traceEvent(node, update));
    }
    const prices = ["close-1", "price-1"];
    expect(trace).toHaveLength(5);
    expect(trace).toEqual(
      expect.arrayContaining([
        { node: "LoadSnapshot", evidenceIds: prices, status: "completed" },
        { node: "Quant", evidenceIds: prices, status: "completed" },
        { node: "Catalyst", evidenceIds: [], status: "completed" },
        { node: "Synthesis", evidenceIds: prices, status: "completed" },
        { node: "Verify", evidenceIds: prices, status: "unresolved" },
      ]),
    );
  });
});

describe("as-of evidence", () => {
  it.each([
    ["missing", null],
    ["late arrival", { ...article, availableAt: late }],
    ["future publication", { ...article, publishedAt: late }],
    ["unknown availability", { ...article, availableAt: null }],
    ["absent availability", { ...article, availableAt: undefined }],
    ["other issuer", { ...article, symbol: "OTHER" }],
  ] as const)("preserves the move with %s news", async (_, news) => {
    const result = await run({ article: news });
    expect(result.snapshot.article).toBeNull();
    expect(result.catalyst.candidate).toBeNull();
    expect(result.hypothesis).toEqual({
      observation,
      candidate: null,
      inference: null,
      cause: "unknown",
    });
    expect(result.verdict.status).toBe("unresolved");
  });

  it.each([
    { previousClose: null },
    { latest: null },
    { latest: { ...latest, availableAt: late } },
    { latest: { ...latest, observedAt: late } },
    { previousClose: { ...previousClose, availableAt: null } },
  ])("represents missing or ineligible prices as unavailable (case %#)", async (changes) => {
    const result = await run(changes);
    expect(result.quant.observation).toBeNull();
    expect(result.catalyst.candidate).toEqual(candidate);
    expect(result.hypothesis).toEqual({
      observation: null,
      candidate: null,
      inference: null,
      cause: "unknown",
    });
    expect(result.verdict.reason).toBe("missing_prices");
  });

  it("retains a measured zero without inferring a positive reaction", async () => {
    const result = await run({ latest: { ...latest, price: previousClose.price } });
    expect(result.hypothesis.observation).toEqual({ ...observation, returnPct: 0 });
    expect(result.hypothesis.inference).toBeNull();
    expect(result.verdict.reason).toBe("no_supported_reaction");
  });

  it("excludes a story published after the price observation from the hypothesis", async () => {
    const result = await run({
      article: { ...article, publishedAt: exampleRun.cutoff, availableAt: exampleRun.cutoff },
    });
    expect(result.catalyst.candidate).toEqual(candidate);
    expect(result.hypothesis.candidate).toBeNull();
    expect(result.verdict.status).toBe("unresolved");
  });

  it("rejects malformed timestamps and ambiguous IDs", async () => {
    expect(() =>
      createResearchGraph({ ...exampleSnapshot, latest: { ...latest, availableAt: "yesterday" } }),
    ).toThrow();
    await expect(run({ article: { ...article, id: latest.id } })).rejects.toThrow(
      "Ambiguous evidence IDs",
    );
    await expect(
      createResearchGraph(exampleSnapshot).invoke({ ...exampleRun, cutoff: "now" }),
    ).rejects.toThrow();
  });
});

describe("independent verification", () => {
  it("does not allow synthesis to assert confirmed causality", async () => {
    const { hypothesis } = await run();
    expect(
      ResearchState.fields.hypothesis.safeParse({ ...hypothesis, cause: "confirmed" }).success,
    ).toBe(false);
  });

  it("rejects a fabricated return in the real graph even with genuine citations", async () => {
    const { synthesize } = nodes;
    vi.spyOn(nodes, "synthesize").mockImplementation((state) => {
      const { hypothesis } = synthesize(state);
      hypothesis.observation = { returnPct: 50, evidenceIds: [previousClose.id, latest.id] };
      return { hypothesis };
    });
    const result = await run();
    expect(result.quant.observation).toEqual(observation);
    expect(result.verdict.status).toBe("rejected");
  });

  it("checks source roles, event, timing and inference against the snapshot", async () => {
    const { hypothesis } = await run();
    function check(claim: Partial<Research["hypothesis"]>, changes: Partial<Snapshot> = {}) {
      const { verdict } = verify({
        snapshot: { ...exampleSnapshot, ...changes },
        hypothesis: { ...hypothesis, ...claim },
      });
      expect(verdict.status).toBe("rejected");
    }
    check({ observation: { returnPct: 4, evidenceIds: [latest.id, previousClose.id] } });
    check({ candidate: { event: "contract_award", evidenceId: "invented" } });
    check({ candidate: { event: "contract_award", evidenceId: latest.id } });
    check({ candidate: null });
    check({}, { article: null });
    check({}, { article: { ...article, event: "annual_meeting" } });
    check({}, { article: { ...article, publishedAt: previousClose.observedAt } });
    check({}, { latest: null });
    check(
      { observation: { returnPct: 0, evidenceIds: [previousClose.id, latest.id] } },
      { latest: { ...latest, price: previousClose.price } },
    );
  });
});
