import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exampleRun, exampleSnapshot, followUpArticle } from "./fixture";
import * as researchTool from "./follow-up";
import { createResearchGraph } from "./graph";
import * as nodes from "./nodes";
import { ResearchState, type Research, type Snapshot } from "./state";
import { traceEvent } from "./trace";
import { verify } from "./verify";

const { article, latest, previousClose } = exampleSnapshot;
const late = "2026-12-18T14:35:00.001Z";
const observation = { returnPct: 4, evidenceIds: ["close-1", "price-1"] };
const candidate = { event: "contract_award", evidenceId: "news-1" };
const missingNews = { ...exampleSnapshot, article: null };
const foundCandidate = { event: "contract_award", evidenceId: followUpArticle.id } as const;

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
    const supervisor = vi.spyOn(nodes, "supervise");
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
    expect(supervisor).not.toHaveBeenCalled();
    expect(synthesis).not.toHaveBeenCalled();
    release[second].resolve();
    expect((await steps.next()).value).toHaveProperty(second);
    expect((await steps.next()).value).toMatchObject({
      Supervisor: { researchDecision: "synthesize", terminationReason: "snapshot_match" },
    });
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
    expect(supervisor).toHaveBeenCalledTimes(1);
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
      researchAttempts: 0,
      maxResearchAttempts: 1,
      followUpFindings: [],
      researchDecision: "synthesize",
      missingEvidence: null,
      terminationReason: "snapshot_match",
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
    expect(trace).toHaveLength(8);
    expect(trace).toEqual(
      expect.arrayContaining([
        { node: "LoadSnapshot", evidenceIds: prices, status: "completed" },
        { node: "Quant", evidenceIds: prices, status: "completed" },
        { node: "Catalyst", evidenceIds: [], status: "completed" },
        { node: "Supervisor", evidenceIds: [], status: "follow_up" },
        { node: "FollowUp", evidenceIds: [], status: "completed" },
        { node: "Supervisor", evidenceIds: [], status: "budget_exhausted" },
        { node: "Synthesis", evidenceIds: prices, status: "completed" },
        { node: "Verify", evidenceIds: prices, status: "unresolved" },
      ]),
    );
  });
});

describe("bounded research", () => {
  it.each([
    ["snapshot_match", exampleSnapshot, [followUpArticle], "supported", 0],
    ["follow_up_match", missingNews, [followUpArticle], "supported", 1],
    ["budget_exhausted", missingNews, [], "unresolved", 1],
    ["budget_exhausted", missingNews, [{ ...followUpArticle, availableAt: late }], "unresolved", 1],
    ["missing_prices", { ...missingNews, latest: null }, [followUpArticle], "unresolved", 0],
  ] as const)(
    "takes one terminal route for %s (case %#)",
    async (reason, snapshot, index, status, attempts) => {
      const search = vi.spyOn(researchTool, "followUp");
      const synthesis = vi.spyOn(nodes, "synthesize");
      const graph = createResearchGraph(snapshot, index);
      const trace = [];
      for await (const step of await graph.stream(exampleRun, { streamMode: "updates" })) {
        for (const [node, update] of Object.entries(step)) trace.push(traceEvent(node, update));
      }

      // Exhaust the stream so any extra search, synthesis or verification fails the test.
      expect(trace[0].node).toBe("LoadSnapshot");
      expect(
        trace
          .slice(1, 3)
          .map((event) => event.node)
          .sort(),
      ).toEqual(["Catalyst", "Quant"]);
      expect(trace.slice(3).map((event) => [event.node, event.status])).toEqual([
        ...(attempts
          ? [
              ["Supervisor", "follow_up"],
              ["FollowUp", "completed"],
            ]
          : []),
        ["Supervisor", reason],
        ["Synthesis", "completed"],
        ["Verify", status],
      ]);
      expect(search).toHaveBeenCalledTimes(attempts);
      expect(synthesis).toHaveBeenCalledTimes(1);
      expect(synthesis.mock.calls[0][0]).toMatchObject({
        ...exampleRun,
        researchAttempts: attempts,
        maxResearchAttempts: 1,
        researchDecision: "synthesize",
        terminationReason: reason,
        missingEvidence:
          reason === "missing_prices" ? "prices" : reason === "budget_exhausted" ? "news" : null,
      });
      if (attempts) {
        expect(search.mock.calls[0][0]).toMatchObject({
          ...exampleRun,
          researchAttempts: 0,
          researchDecision: "follow_up",
          missingEvidence: "news",
          terminationReason: null,
        });
        expect(trace[4]).toEqual({
          node: "FollowUp",
          evidenceIds: status === "supported" ? [followUpArticle.id] : [],
          status: "completed",
        });
      }
    },
  );

  it("keeps the original snapshot and specialist results intact after a successful search", async () => {
    const fetch = vi.fn().mockRejectedValue(new Error("Unexpected network call"));
    vi.stubGlobal("fetch", fetch);
    const result = await createResearchGraph(missingNews, [followUpArticle]).invoke(exampleRun);
    expect(result.snapshot).toEqual(missingNews);
    expect(Object.isFrozen(result.snapshot)).toBe(true);
    expect(Object.isFrozen(result.snapshot.latest)).toBe(true);
    expect(result.catalyst.candidate).toBeNull();
    expect(result.followUpFindings).toEqual([followUpArticle]);
    expect(Object.isFrozen(result.followUpFindings[0])).toBe(true);
    expect(result.hypothesis).toEqual({
      observation,
      candidate: foundCandidate,
      inference: "possible_positive_reaction",
      cause: "unknown",
    });
    expect(result.verdict.checkedIds).toEqual([...observation.evidenceIds, followUpArticle.id]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("passes only the fixed query to the tool and checks first availability after retrieval", () => {
    const search = vi.fn(
      researchTool.createNewsSearch([{ ...followUpArticle, availableAt: late }]),
    );
    const state = nodes.loadSnapshot(exampleRun, missingNews);
    const update = researchTool.followUp({ ...exampleRun, ...state }, search);
    expect(search.mock.calls).toEqual([[exampleRun]]);
    expect(search.mock.results[0].value).toHaveLength(1);
    expect(update).toEqual({ researchAttempts: 1, followUpFindings: [] });
  });

  it.each([
    ["late first availability", { availableAt: late }],
    ["unknown availability", { availableAt: null }],
    ["absent availability", { availableAt: undefined }],
    ["malformed timestamp", { availableAt: "yesterday" }],
    ["future publication", { publishedAt: late }],
    ["availability before publication", { availableAt: article.availableAt }],
    ["wrong issuer", { symbol: "OTHER" }],
    ["unrelated event", { event: "annual_meeting" }],
    ["publication at previous close", { publishedAt: previousClose.observedAt }],
    ["publication after latest price", { publishedAt: exampleRun.cutoff }],
    ["price ID collision", { id: latest.id }],
    ["invalid ID", { id: "private data" }],
  ] as const)("rejects %s and preserves the observed gain", async (_, changes) => {
    const result = await createResearchGraph(missingNews, [
      { ...followUpArticle, ...changes },
    ]).invoke(exampleRun);
    expect(result).toMatchObject({
      ...exampleRun,
      researchAttempts: 1,
      terminationReason: "budget_exhausted",
      followUpFindings: [],
      hypothesis: { observation, candidate: null, inference: null, cause: "unknown" },
      verdict: { status: "unresolved", checkedIds: observation.evidenceIds },
    });
  });

  it("keeps a loss separate from a successful news match", async () => {
    const graph = createResearchGraph({ ...missingNews, latest: { ...latest, price: 96 } }, [
      followUpArticle,
    ]);
    const result = await graph.invoke(exampleRun);
    expect(result.terminationReason).toBe("follow_up_match");
    expect(result.hypothesis).toEqual({
      observation: { ...observation, returnPct: -4 },
      candidate: foundCandidate,
      inference: null,
      cause: "unknown",
    });
    expect(result.verdict.status).toBe("unresolved");
  });

  it("ignores snapshot collisions and repeats, then verifies every distinct eligible finding", async () => {
    const snapshot = {
      ...exampleSnapshot,
      article: { ...article, event: "annual_meeting" },
    } as const;
    const another = { ...followUpArticle, id: "news-3", publishedAt: latest.observedAt };
    const graph = createResearchGraph(snapshot, [
      article,
      { ...followUpArticle, symbol: "OTHER" },
      followUpArticle,
      followUpArticle,
      another,
    ]);
    const result = await graph.invoke(exampleRun);
    expect(result.followUpFindings).toEqual([followUpArticle, another]);
    expect(result.hypothesis.candidate).toEqual(foundCandidate);
    expect(result.verdict).toMatchObject({
      checkedIds: ["close-1", "price-1", "news-1", "news-2", "news-3"],
      status: "supported",
    });
  });

  it("replaces an out-of-window candidate only in the hypothesis", async () => {
    const snapshot = {
      ...exampleSnapshot,
      article: { ...article, publishedAt: previousClose.observedAt },
    };
    const result = await createResearchGraph(snapshot, [followUpArticle]).invoke(exampleRun);
    expect(result.catalyst.candidate).toEqual(candidate);
    expect(result.hypothesis.candidate).toEqual(foundCandidate);
    expect(result.verdict.status).toBe("supported");
  });

  it("isolates simultaneous and repeated searches with different cutoffs on one compiled graph", async () => {
    const source = { ...followUpArticle };
    const graph = createResearchGraph(
      {
        ...missingNews,
        latest: { ...latest, availableAt: latest.observedAt },
      },
      [source],
    );
    source.availableAt = late;
    const earlier = { ...exampleRun, cutoff: latest.observedAt };
    const [hit, miss] = await Promise.all([graph.invoke(exampleRun), graph.invoke(earlier)]);
    expect(hit.followUpFindings).toEqual([followUpArticle]);
    expect(hit.researchAttempts).toBe(1);
    expect(miss).toMatchObject({
      ...earlier,
      followUpFindings: [],
      researchAttempts: 1,
      terminationReason: "budget_exhausted",
      hypothesis: { observation, candidate: null },
    });
    expect(await graph.invoke(exampleRun)).toEqual(hit);
    expect(await graph.invoke(earlier)).toEqual(miss);
  });

  it("prevents callers from injecting findings or increasing the budget", async () => {
    const forged = {
      ...exampleRun,
      researchAttempts: 0,
      maxResearchAttempts: 99,
      followUpFindings: [article],
    };
    const result = await createResearchGraph(missingNews).invoke(forged);
    expect(result).toMatchObject({
      researchAttempts: 1,
      maxResearchAttempts: 1,
      followUpFindings: [],
      terminationReason: "budget_exhausted",
    });
    const search = vi.fn();
    expect(() => researchTool.followUp(result, search)).toThrow("Research budget exhausted");
    expect(search).not.toHaveBeenCalled();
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
  it("rejects forged citations and invalid findings even when the cited match is genuine", async () => {
    const result = await createResearchGraph(missingNews, [followUpArticle]).invoke(exampleRun);
    for (const extra of [
      { ...article, availableAt: late },
      { ...article, availableAt: null },
      { ...article, symbol: "OTHER" },
      { ...article, publishedAt: previousClose.observedAt },
      { ...article, event: "annual_meeting" as const },
      { ...article, id: latest.id },
      followUpArticle,
    ]) {
      const { verdict } = verify({ ...result, followUpFindings: [followUpArticle, extra] });
      expect(verdict.status).toBe("rejected");
    }
    expect(verify({ ...result, followUpFindings: [] }).verdict.status).toBe("rejected");
    expect(verify({ ...result, cutoff: latest.observedAt }).verdict.status).toBe("rejected");
    const forged = {
      ...result.hypothesis,
      candidate: { ...foundCandidate, evidenceId: "invented" },
    };
    expect(verify({ ...result, hypothesis: forged }).verdict.status).toBe("rejected");
  });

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
        ...exampleRun,
        followUpFindings: [],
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
