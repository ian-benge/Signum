import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { envSchema } from "../env";
import { licenseConfigFromEnv } from "../market-data/licensing";
import { AiOrchestration } from "./orchestration";
import { AnthropicProvider } from "./anthropic-adapter";
import { GatewayAiProvider } from "./gateway-adapter";
import { GeminiProvider } from "./gemini-adapter";
import * as policy from "./evidence-policy";
import * as registry from "./reviewed-grants";

const env = envSchema.parse({
  NODE_ENV: "development",
  MARKET_DATA_LICENSE_ACKNOWLEDGED: true,
  AI_GATEWAY_API_KEY: "fixture",
  ANTHROPIC_API_KEY: "fixture",
  GOOGLE_GENERATIVE_AI_API_KEY: "fixture",
});
const source: policy.SourceRights = {
  ...licenseConfigFromEnv(env, "alpaca"),
  provider: "alpaca",
  feed: "iex",
  latency: "realtime",
  interval: "1d",
  symbol: "XYZ",
};
const target = {
  application: "research_cli",
  use: "personal_inference",
  destination: "openai",
  processorFingerprint: "test-project",
  projection: "ratios",
  retention: "private",
} as const;
const grant: policy.ProcessingGrant = {
  ...source,
  ...target,
  reference: "simulated",
  revoked: false,
  symbols: ["XYZ"],
  accountFingerprint: "test-source",
  validFrom: "2026-01-01T00:00:00Z",
  expiresAt: "2027-01-01T00:00:00Z",
};
const allowed = () => policy.permitsProcessing(source, "test-source", target);
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("source and destination policy", () => {
  it("distinguishes local calculations and the five sensitive uses", () => {
    expect(policy.surfaceAllows(source, "local_quant")).toBe(true);
    expect(policy.surfaceAllows(source, "personal_inference")).toBe(true);
    expect(source.permittedSurfaces).not.toContain("ai_analysis_input");
    expect(allowed()).toBe(false);
    for (const use of [
      "production_inference",
      "historical_storage",
      "external_redistribution",
      "hosted_trace",
    ] as const) {
      expect(policy.surfaceAllows(source, use)).toBe(false);
    }
    const shared = {
      ...source,
      ...licenseConfigFromEnv(
        { ...env, MARKET_DATA_LICENSE_SCOPE: "internal_team" },
        "alpaca",
      ),
    };
    expect(policy.surfaceAllows(shared, "production_inference")).toBe(true);
    expect(policy.surfaceAllows(shared, "historical_storage")).toBe(true);
    expect(policy.surfaceAllows(shared, "external_redistribution")).toBe(false);
    const broad = {
      ...source,
      ...licenseConfigFromEnv(
        { ...env, MARKET_DATA_LICENSE_SCOPE: "redistributable" },
        "alpaca",
      ),
    };
    expect(policy.surfaceAllows(broad, "external_redistribution")).toBe(true);
    for (const use of [
      "production_inference",
      "historical_storage",
      "external_redistribution",
    ] as const) {
      expect(
        policy.permitsProcessing(broad, "test-source", { ...target, use }),
      ).toBe(false);
    }
  });

  it("requires an exact active account, symbol, feed, scope, application, projection and processor match", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL", undefined);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-18T21:30:00Z"));
    const grants = vi
      .spyOn(registry, "reviewedGrants")
      .mockReturnValue([grant]);
    expect(allowed()).toBe(true);
    for (const patch of [
      { reference: " " },
      { revoked: true },
      { validFrom: "2027-01-01" },
      { expiresAt: "2026-12-18T21:30:00Z" },
      { expiresAt: "bad" },
      { accountFingerprint: "other" },
      { symbols: ["SPY"] },
      { provider: "massive" },
      { feed: "sip" },
      { latency: "delayed_15m" },
      { interval: "5m" },
      { licenseScopeId: "alpaca:internal_team" },
      { application: "reports" },
      { use: "production_inference" },
      { processorFingerprint: "other" },
      { destination: "openai_count" },
      { destination: "gateway" },
      { projection: "raw" },
      { retention: "unknown" },
    ] satisfies Partial<policy.ProcessingGrant>[]) {
      grants.mockReturnValue([{ ...grant, ...patch }]);
      expect(allowed(), JSON.stringify(patch)).toBe(false);
    }
    grants.mockReturnValue([grant]);
    vi.stubEnv("VERCEL", "1");
    expect(allowed()).toBe(false);
    vi.stubEnv("VERCEL", undefined);
    vi.stubEnv("NODE_ENV", "production");
    expect(allowed()).toBe(false);
  });

  it("fails closed on absent or restricted inputs", () => {
    const index = new Map([
      ["a", true],
      ["b", false],
    ]);
    expect(policy.dependenciesAllowed(["a"], index, Boolean)).toBe(true);
    for (const ids of [[], ["a", "missing"], ["a", "b"]]) {
      expect(policy.dependenciesAllowed(ids, index, Boolean)).toBe(false);
    }
  });
});

describe("legacy AI dispatch", () => {
  const prompt = {
    task: "book_risk",
    userPrompt: "private test prompt",
    schema: z.string(),
  };
  it("rejects a forged category and later changes to the approved task, prompt or schema", async () => {
    const service = new AiOrchestration({ env });
    const get = vi.spyOn(service, "getProvider");
    const safe = policy.projectSharedPrompt({
      ...prompt,
      evidence: "desk_public",
      userPrompt: "Review the check",
    });
    for (const request of [
      { ...prompt, evidence: "desk_public" as const },
      { ...safe, userPrompt: "replacement" },
      { ...safe, systemPrompt: "replacement" },
      { ...safe, schema: z.string().describe("private details") },
      { ...safe, task: "section_drafting" },
    ]) {
      await expect(service.generateStructured(request)).rejects.toMatchObject({
        reason: "processing_restriction",
      });
    }
    expect(get).not.toHaveBeenCalled();
    expect(policy.permitsSharedPrompt("desk_public", "anthropic", safe)).toBe(
      true,
    );
    expect(policy.permitsSharedPrompt("desk_public", "openai_web", safe)).toBe(
      false,
    );
    for (const category of ["issuer_search", "article_search"] as const) {
      expect(policy.permitsSharedPrompt(category, "openai_web")).toBe(true);
      expect(policy.permitsSharedPrompt(category, "openai")).toBe(false);
      expect(policy.permitsSharedPrompt(category, "gateway")).toBe(false);
    }
  });
  it("denies unclassified input and mixed prose before the SDK, gateway or fallback", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const service = new AiOrchestration({ env });
    const get = vi.spyOn(service, "getProvider");
    for (const evidence of [undefined, "report", "desk_pack"] as const) {
      await expect(
        service.generateStructured({ ...prompt, evidence }),
      ).rejects.toThrow(/no permitted/);
    }
    expect(get).not.toHaveBeenCalled();
    for (const provider of [
      new GatewayAiProvider(),
      new GeminiProvider({ apiKey: "fixture" }),
      new AnthropicProvider({ apiKey: "fixture" }),
    ]) {
      await expect(provider.generateStructured(prompt)).rejects.toThrow(
        /not authorized/,
      );
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("checks each retry and fallback after a permission change and suppresses error bodies", async () => {
    const call = vi.fn().mockRejectedValue(new Error("sensitive error"));
    const adapter = { generateStructured: call };
    const service = new AiOrchestration({
      env,
      providers: { gateway: adapter, anthropic: adapter, gemini: adapter },
      retryDelayMs: 1,
    });
    const check = vi
      .spyOn(policy, "permitsSharedPrompt")
      .mockImplementation(
        (_, destination) =>
          destination === "gateway" && call.mock.calls.length === 0,
      );
    const error = await service
      .generateStructured({ ...prompt, evidence: "report" })
      .catch((e) => e);
    expect(call).toHaveBeenCalledOnce();
    expect(check.mock.calls.map(([, id]) => id)).toEqual([
      "gateway",
      "gateway",
      "gateway",
      "anthropic",
      "gemini",
    ]);
    expect(error.message).toMatch(/AiOrchestration failed/);
    expect(JSON.stringify(error.usageEvents)).not.toContain("sensitive error");
  });
});
