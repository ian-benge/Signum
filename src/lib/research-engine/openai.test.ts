import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exampleRun, exampleSnapshot, followUpArticle } from "./fixture";
import { createResearchGraph } from "./graph";
import { openAIProvider } from "./openai";

const abstain = { result: { kind: "abstain", missingInformation: ["Order details are missing"] } };
const message = (text: string) => ({ type: "message", content: [{ type: "output_text", text }] });
const search = {
  type: "function_call",
  call_id: "call_example",
  name: "searchNews",
  arguments: '{"symbol":"QFLX"}',
};
function envelope(output: unknown[], status = "completed") {
  return { status, output, usage: { input_tokens: 120, output_tokens: 25 } };
}

// A fake HTTP boundary exercises the real adapter, including preflight.
function stubResponses(...results: unknown[]) {
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (!init.signal) throw new Error("missing abort signal");
    if (url.endsWith("/input_tokens")) return Response.json({ input_tokens: 120 });
    return Response.json(results.shift() ?? null);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
const run = () =>
  createResearchGraph({ ...exampleSnapshot, article: null }, [followUpArticle], {
    provider: openAIProvider("test-only"),
    models: { catalyst: "gpt-6.3-astra" },
    limits: { maxRetries: 0, maxOutputTokens: 500 },
  }).invoke(exampleRun);

beforeEach(() => {
  vi.stubEnv("SIGNUM_RESEARCH_LIVE", "1");
  vi.stubEnv("LANGSMITH_TRACING", "false");
  vi.stubEnv("LANGCHAIN_TRACING_V2", "false");
  vi.stubEnv("LANGCHAIN_TRACING", undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("OpenAI Responses adapter without network access", () => {
  it("rejects unregistered providers before even a provider-supplied permission check", async () => {
    const countInput = vi.fn();
    const generate = vi.fn();
    const maySend = vi.fn(() => true);
    const provider = { name: "openai" as const, countInput, generate };
    for (const transport of [
      provider,
      { ...provider, maySend },
      { ...openAIProvider("test"), countInput },
    ]) {
      const state = await createResearchGraph(exampleSnapshot, [], { provider: transport }).invoke(
        exampleRun,
      );
      expect(state.modelReview?.reason).toBe("permission_denied");
    }
    vi.stubEnv("SIGNUM_RESEARCH_LIVE", undefined);
    const snapshot = { ...exampleSnapshot, latest: { ...exampleSnapshot.latest, price: 300 } };
    expect(() => createResearchGraph(snapshot, [], { provider })).toThrow(/opt-in/);
    expect(maySend).not.toHaveBeenCalled();
    expect(countInput).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(Object.isFrozen(openAIProvider("test"))).toBe(true);
  });

  it("blocks custom snapshots and noncanonical tool output before further counting", async () => {
    const fetch = stubResponses(envelope([search]));
    const options = { provider: openAIProvider("test-only"), limits: { maxRetries: 0 } };
    const state = await createResearchGraph(
      { ...exampleSnapshot, latest: { ...exampleSnapshot.latest, price: 12345 } },
      [],
      options,
    ).invoke(exampleRun);
    expect(state.modelReview?.reason).toBe("permission_denied");
    expect(state.agent?.budget.modelCalls).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
    expect(Object.isFrozen(exampleSnapshot.latest)).toBe(true);
    const altered = { ...followUpArticle, id: "sensitive-id" };
    const result = await createResearchGraph(
      { ...exampleSnapshot, article: null },
      [altered],
      options,
    ).invoke(exampleRun);
    expect(result.modelReview?.status).toBe("fallback");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(fetch.mock.calls)).not.toContain(altered.id);
  });

  it("preserves an approved assessment across a Synthesis tool lookup", async () => {
    const assessment = {
      result: {
        kind: "assessment",
        observations: [{ kind: "return_pct", value: 4, evidenceIds: ["close-1", "price-1"] }],
        factualClaims: [{ kind: "contract_award", value: "reported", evidenceIds: ["news-1"] }],
        interpretation: "Demand could rise.",
        competingExplanations: ["A sector rally."],
        missingInformation: [],
      },
    };
    const fetch = stubResponses(
      envelope([message(JSON.stringify(assessment))]),
      envelope([{ ...search, name: "retrieveCompanyFilings" }]),
      envelope([message(JSON.stringify(abstain))]),
    );
    const state = await createResearchGraph(exampleSnapshot, [], {
      provider: openAIProvider("test-only"),
      limits: { maxRetries: 0 },
    }).invoke(exampleRun);
    expect(state.modelReview?.status).toBe("abstained");
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(String(fetch.mock.calls[5][1].body)).toContain("filing-1");
  });

  it("advertises only local functions and returns facts in a new stateless request", async () => {
    const fetch = stubResponses(
      envelope([{ type: "reasoning", encrypted_content: "private" }, search]),
      envelope([message(JSON.stringify(abstain))]),
    );
    const result = await run();
    expect(result.agent?.result).toEqual(abstain.result);
    expect(result.modelReview?.status).toBe("abstained");
    expect(result.followUpFindings).toEqual([followUpArticle]);
    expect(fetch).toHaveBeenCalledTimes(4);
    const [preflight, first, nextPreflight, second] = fetch.mock.calls.map(([url, init], i) => {
      expect(url).toBe("https://api.openai.com/v1/responses" + (i % 2 ? "" : "/input_tokens"));
      expect(init).toMatchObject({ cache: "no-store", redirect: "error", method: "POST" });
      return JSON.parse(String(init.body));
    });
    expect(first).toEqual({
      ...preflight,
      max_output_tokens: 500,
      store: false,
      service_tier: "default",
    });
    expect(second).toEqual({
      ...nextPreflight,
      max_output_tokens: 500,
      store: false,
      service_tier: "default",
    });
    expect(first).toMatchObject({
      model: "gpt-6.3-astra",
      parallel_tool_calls: false,
      text: {
        format: {
          name: "catalyst",
          type: "json_schema",
          strict: true,
          schema: { type: "object", additionalProperties: false, required: ["result"] },
        },
      },
    });
    expect(first.tools).toHaveLength(5);
    for (const tool of first.tools) {
      expect(tool).toMatchObject({
        type: "function",
        strict: true,
        parameters: { additionalProperties: false, required: ["symbol"] },
      });
    }
    expect(first.input).not.toContain("news-2");
    expect(second.tools).toEqual([]);
    expect(second.input).toContain("news-2");
    expect(second.input).not.toContain("private");
    expect(second.input).not.toContain(followUpArticle.headline);
    expect(JSON.stringify(result)).not.toContain("test-only");
  });

  it.each([
    envelope([search, search]),
    envelope([message(JSON.stringify(abstain)), search]),
    envelope([{ ...search, arguments: "{" }]),
    envelope([message('{"result":')]),
    envelope([message(JSON.stringify({ ...abstain, call: search }))]),
    envelope([{ type: "message", content: [{ type: "refusal" }] }]),
    envelope([search], "incomplete"),
    envelope([{ type: "web_search_call" }]),
  ])("does not execute mixed, invalid, or incomplete responses (case %#)", async (response) => {
    const fetch = stubResponses(response);
    const state = await run();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(state.researchAttempts).toBe(0);
    expect(state.agent?.budget).toMatchObject({ inputTokens: 120, outputTokens: 25 });
    expect(state.modelReview?.reason).toBe("invalid_output");
  });

  it("discards even a JSON-escaped credential echo before it reaches state", async () => {
    const body = '{"result":{"kind":"abstain","missingInformation":["test\\u002donly"]}}';
    stubResponses(envelope([message(body)]));
    const result = await run();
    expect(JSON.stringify(result)).not.toContain("test-only");
    expect(result.modelReview?.reason).toBe("invalid_output");
    expect(result.agent?.budget.outputTokens).toBe(25);
  });

  it("fails closed when token counting fails and never exposes a provider error body", async () => {
    const fetch = vi.fn(async () => new Response("private", { status: 403 }));
    vi.stubGlobal("fetch", fetch);
    const result = await run();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.modelReview?.reason).toBe("provider_error");
    expect(result.agent?.budget.reservedNanoUsd).toBe(0);
    expect(JSON.stringify(result)).not.toContain("private");
  });
});
