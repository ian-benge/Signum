import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exampleRun, exampleSnapshot } from "./fixture";
import { createResearchGraph } from "./graph";
import type { ResearchOptions } from "./harness";
import { mockProvider, mockReply, type ModelRequest } from "./model";
import * as tools from "./tools";
import * as transport from "./openai";

const run = (options: ResearchOptions) =>
  createResearchGraph(exampleSnapshot, [], options).invoke(exampleRun);
const again = () => ({ call: { name: "searchNews", arguments: { symbol: "QFLX" } } });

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

describe("invocation limits", () => {
  it.each([
    [{ maxModelCalls: 0 }, "model_limit", 0],
    [{ maxModelCalls: 1 }, "model_limit", 1],
    [{ maxIterations: 1 }, "iteration_limit", 1],
    [{ maxTokens: 1600 }, "token_limit", 0],
    [{ maxTokens: 2200 }, "token_limit", 1],
  ] as const)("enforces a shared budget (case %#)", async (limits, reason, calls) => {
    const answer = vi.fn(mockReply);
    const result = await run({ limits, provider: mockProvider(answer) });
    expect(answer).toHaveBeenCalledTimes(calls);
    expect(result.modelReview).toMatchObject({ status: "fallback", reason });
    expect(result.hypothesis.observation?.returnPct).toBe(4);
  });

  it.each([0, 1])("terminates repeated requests at %i tool calls", async (maxToolCalls) => {
    const read = vi.spyOn(tools, "readTool");
    const result = await run({ limits: { maxToolCalls }, provider: mockProvider(again) });
    expect(read).toHaveBeenCalledTimes(maxToolCalls);
    expect(result.researchAttempts).toBe(maxToolCalls);
    expect(result.agent?.budget.modelCalls).toBe(maxToolCalls + 1);
    expect(result.modelReview?.reason).toBe("tool_limit");
  });

  it("never gives Synthesis a fresh attempt after Catalyst searched", async () => {
    const provider = mockProvider((request) =>
      request.context.toolResult && request.task === "catalyst" ? mockReply(request) : again(),
    );
    const result = await run({ provider });
    expect(result.researchAttempts).toBe(1);
    expect(result.agent?.budget.modelCalls).toBe(3);
    expect(result.modelReview?.reason).toBe("tool_limit");
  });

  it("bounds retries by the model-call cap and returns the deterministic baseline", async () => {
    const answer = vi.fn(() => {
      throw new Error("sensitive provider body");
    });
    const state = await run({
      provider: mockProvider(answer),
      limits: { maxRetries: 2, maxModelCalls: 2 },
    });
    const baseline = await createResearchGraph(exampleSnapshot).invoke(exampleRun);
    expect(state.verdict).toEqual(baseline.verdict);
    expect(state.hypothesis).toEqual(baseline.hypothesis);
    expect(state.modelReview?.reason).toBe("model_limit");
    expect(answer).toHaveBeenCalledTimes(2);
    expect(state.agent?.budget.attempts.map((row) => row.status)).toEqual([
      "provider_error",
      "provider_error",
    ]);
    expect(JSON.stringify(state)).not.toContain("sensitive provider body");
  });

  it("reserves the full unknown usage of a failed call and counts a successful retry", async () => {
    const answer = vi.fn(mockReply).mockRejectedValueOnce(new Error("down"));
    const state = await run({ provider: mockProvider(answer) });
    const budget = state.agent!.budget;
    expect(state.modelReview?.status).toBe("review_required");
    expect(budget.modelCalls).toBe(4);
    expect(budget.iterations).toBe(3);
    expect(budget.attempts.map((row) => row.attempt)).toEqual([1, 2, 1, 1]);
    expect(budget.reservedTokens).toBe(
      budget.inputTokens + budget.outputTokens + budget.attempts[0].reservedTokens,
    );
    expect(budget.attempts[0].reservedTokens).toBeGreaterThan(1500);
  });

  it("aborts and stops waiting even for an uncooperative adapter", async () => {
    let signal: AbortSignal | undefined;
    const provider = mockProvider();
    provider.generate = async (_, cancel) => {
      signal = cancel;
      return new Promise(() => {});
    };
    const state = await run({ provider, limits: { maxRetries: 0, timeoutMs: 30 } });
    expect(signal?.aborted).toBe(true);
    expect(state.modelReview?.reason).toBe("timeout");
    expect(state.agent?.budget.modelCalls).toBe(1);
  });

  it("cannot start another retry after the run deadline", async () => {
    const provider = mockProvider(() => new Promise(() => {}));
    const result = await run({ provider, limits: { runTimeoutMs: 40, timeoutMs: 1000 } });
    expect(result.modelReview?.reason).toBe("timeout");
    expect(result.agent!.budget.modelCalls).toBeLessThanOrEqual(1);
  });

  it.each(["malformed", "failed", "timeout"] as const)("charges a %s lookup", async (failure) => {
    const readers = tools.syntheticReaders(() => []);
    readers.searchNews = vi.fn(async () => {
      if (failure === "timeout") return new Promise(() => {});
      if (failure === "failed") throw new Error("private");
      return [{ id: "private" }];
    });
    vi.spyOn(tools, "syntheticReaders").mockReturnValue(readers);
    const state = await run({ provider: mockProvider(again), limits: { timeoutMs: 40 } });
    expect(readers.searchNews).toHaveBeenCalledExactlyOnceWith(exampleRun, expect.any(AbortSignal));
    expect(state.researchAttempts).toBe(1);
    expect(state.agent?.lookup).toBe("searchNews");
    expect(state.modelReview?.reason).toBe(failure === "timeout" ? "timeout" : "tool_error");
    expect(state.followUpFindings).toEqual([]);
  });

  it("limits the higher spend ceiling to opted-in development comparisons without retries", () => {
    const compare = (maxCostMicroUsd: number, maxRetries = 0) =>
      createResearchGraph(exampleSnapshot, [], {
        comparison: true,
        limits: { maxCostMicroUsd, maxRetries },
      });
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SIGNUM_RESEARCH_LIVE", "1");
    expect(() => compare(500_000)).toThrow();
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("SIGNUM_RESEARCH_LIVE", undefined);
    expect(() => compare(500_000)).toThrow();
    vi.stubEnv("SIGNUM_RESEARCH_LIVE", "1");
    expect(() => compare(500_000)).not.toThrow();
    expect(() => compare(500_001)).toThrow();
    expect(() => compare(500_000, 1)).toThrow();
    expect(() =>
      createResearchGraph(exampleSnapshot, [], { limits: { maxCostMicroUsd: 150_001 } }),
    ).toThrow();
  });

  it("enforces hard ceilings even at graph construction", () => {
    expect(() =>
      createResearchGraph(exampleSnapshot, [], { limits: { maxToolCalls: 2 } }),
    ).toThrow();
    expect(() =>
      createResearchGraph(exampleSnapshot, [], { limits: { maxCostMicroUsd: 150001 } }),
    ).toThrow();
    expect(() =>
      createResearchGraph(exampleSnapshot, [], { limits: { maxRetries: Infinity } }),
    ).toThrow();
  });
});

describe("cost and token accounting", () => {
  function priced() {
    vi.stubEnv("SIGNUM_RESEARCH_LIVE", "1");
    vi.spyOn(transport, "isOpenAIProvider").mockReturnValue(true);
    const provider = mockProvider();
    return {
      ...provider,
      name: "openai" as const,
      maySend: () => true,
      countInput: vi.fn(async () => 100),
      generate: vi.fn(async (request: ModelRequest) => ({
        data: mockReply(request),
        usage: { inputTokens: 100, outputTokens: 20 },
      })),
    };
  }

  it("calculates estimates from reported usage with separate, conservative per-model reservations", async () => {
    const provider = priced();
    const state = await run({
      provider,
      models: { synthesis: "gpt-6.3-astra" },
      limits: { maxOutputTokens: 100 },
    });
    expect(state.agent?.budget).toMatchObject({
      inputTokens: 300,
      outputTokens: 60,
      reservedTokens: 360,
      estimatedNanoUsd: 100 * 100 + 20 * 500 + 2 * (100 * 8000 + 20 * 40000),
      reservedNanoUsd: 100 * 300 + 20 * 550 + 2 * (100 * 22000 + 20 * 44000),
    });
  });

  it("blocks before dispatch when the preflight plus maximum output would exceed the cap", async () => {
    const provider = priced();
    const state = await run({ provider, limits: { maxCostMicroUsd: 84, maxOutputTokens: 100 } });
    expect(provider.countInput).toHaveBeenCalledTimes(1);
    expect(provider.generate).not.toHaveBeenCalled();
    expect(state.modelReview?.reason).toBe("cost_limit");
  });

  it("does not spend an uncertain reservation again on retry", async () => {
    const provider = priced();
    provider.generate.mockRejectedValueOnce(new Error("timeout"));
    const state = await run({ provider, limits: { maxCostMicroUsd: 85, maxOutputTokens: 100 } });
    expect(provider.generate).toHaveBeenCalledTimes(1);
    expect(state.agent?.budget.reservedNanoUsd).toBe(85000);
    expect(state.modelReview?.reason).toBe("cost_limit");
  });

  it("stops on usage higher than the authorized request and records the reported counts", async () => {
    const state = await run({ provider: priced(), limits: { maxOutputTokens: 16 } });
    expect(state.agent?.budget).toMatchObject({
      modelCalls: 1,
      inputTokens: 100,
      outputTokens: 20,
    });
    expect(state.modelReview?.reason).toBe("usage_mismatch");
  });
});
