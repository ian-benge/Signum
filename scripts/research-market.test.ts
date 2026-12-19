import { spawnSync } from "node:child_process";
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as registry from "../src/lib/ai/reviewed-grants";
import type { ProcessingGrant } from "../src/lib/ai/evidence-policy";
import { credentialFingerprint } from "../src/lib/research-engine/market-source";
import {
  marketProjection,
  massiveTechnicalProjection,
} from "../src/lib/research-engine/market-policy";
import { resetUsageStore } from "../src/lib/market-data/usage";
import * as settings from "./research-env";
import { marketSettings } from "./research-env";
import { runMarket } from "./research-market";

// Leave room for the child process's own 20-second deadline on cold starts.
vi.setConfig({ testTimeout: 25_000 });

const cli = fileURLToPath(new URL("./research-demo.ts", import.meta.url));
const tsconfig = fileURLToPath(new URL("../tsconfig.json", import.meta.url));
let directory: string;
let file: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "signum-market-"));
  file = join(directory, ".env.development.local");
  writeFileSync(
    file,
    [
      "ALPACA_DATA_KEY_ID=test-id",
      "ALPACA_DATA_SECRET_KEY=test-market-secret",
      "OPENAI_RESEARCH_API_KEY=test-model-secret",
      "SUPABASE_SERVICE_ROLE_KEY=unrelated-secret",
      "SIGNUM_RESEARCH_LIVE=1",
      "NODE_ENV=development",
      "MARKET_DATA_LICENSE_SCOPE=single_user_development",
    ].join("\n"),
  );
});

afterEach(() => {
  resetUsageStore();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  unlinkSync(file);
  rmdirSync(directory);
});

// Run the actual router, adapter, graph and CLI. No request can leave the
// child. Unexpected requests (including tracing or a preflight) exit 99.
const preload = `
  const Clock = Date;
  globalThis.Date = class extends Clock {
    static now() { return Clock.parse("2026-12-18T22:10:00Z"); }
    constructor(...args) { super(...(args.length ? args : [Date.now()])); }
  };
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    const permit = process.env.TEST_REQUESTS;
    if (permit === "none") process.exit(99);
    if (url.origin === "https://data.alpaca.markets" &&
        /^\\/v2\\/stocks\\/(NVDA|SPY)\\/bars$/.test(url.pathname)) {
      if (init.headers["APCA-API-SECRET-KEY"] !== "test-market-secret" ||
          init.method !== "GET" || url.searchParams.get("adjustment") !== "split") process.exit(99);
      if (permit === "missing") return new Response("test-market-secret", { status: 403 });
      const close = url.pathname.includes("NVDA") ? 105.25 : 102;
      const bars = [17, 18].map(day => ({
        t: "2026-12-" + day + "T05:00:00Z", o: 100, l: 99, h: 110, c: day === 17 ? 100 : close, v: 1234567
      }));
      return Response.json({ bars });
    }
    process.exit(99);
  };
`;

function run(
  args: string[],
  requests: "none" | "bars" | "missing",
  env: Record<string, string | undefined> = {},
) {
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      import.meta.resolve("tsx"),
      "--import",
      "data:text/javascript," + encodeURIComponent(preload),
      cli,
      "--market",
      "--symbol",
      "nvda",
      ...args,
    ],
    {
      cwd: directory,
      encoding: "utf8",
      timeout: 20_000,
      env: {
        NODE_ENV: "development",
        SystemRoot: process.env.SystemRoot,
        PATH: process.env.PATH,
        TSX_TSCONFIG_PATH: tsconfig,
        TEST_REQUESTS: requests,
        LANGSMITH_TRACING_V2: "true",
        LANGCHAIN_VERBOSE: "true",
        ...env,
      },
    },
  );
  if (result.error) throw result.error;
  expect(result.status, result.stderr).not.toBe(99);
  expect(result.stdout + result.stderr).not.toMatch(
    /test-market-secret|test-model-secret|unrelated-secret|QFLX|VTRX/,
  );
  return result;
}

it("projects only the market settings and respects the shell over the local file", () => {
  const env = marketSettings(directory, { NODE_ENV: "test", ALPACA_STOCK_FEED: "sip" });
  expect(env.NODE_ENV).toBe("test");
  expect(env.ALPACA_STOCK_FEED).toBe("sip");
  expect(env.ALPACA_DATA_KEY_ID).toBe("test-id");
  expect(env.SUPABASE_SERVICE_ROLE_KEY).toBeUndefined();
  expect(env).not.toHaveProperty("OPENAI_RESEARCH_API_KEY");
});

it.each([
  ["NVDA", "--provider", "massive", "--reads", "4"],
  ["JPM", "--provider", "massive", "--live", "--context", "rich"],
  ["NVDA", "--provider", "massive", "--live", "--context", "light"],
  ["NVDA", "--provider", "alpaca", "--context", "light"],
  ["NVDA", "--provider", "massive", "--provider", "kaggle"],
  ["NVDA", "--provider", "kaggle", "--reads", "5"],
  ["NVDA", "--provider", "kaggle", "--context", "unknown"],
  ["NVDA", "--provider", "unknown"],
  ["UNLISTED", "--provider", "kaggle"],
])(
  "rejects incompatible or ambiguous source options before reading any account settings (%s %s %s %s %s)",
  async (...args) => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL", undefined);
    const previous = process.exitCode;
    const market = vi.spyOn(settings, "marketSettings");
    const processor = vi.spyOn(settings, "researchSettings");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn());
    try {
      await runMarket(["--symbol", ...args]);
      expect(process.exitCode).toBe(1);
      expect(market).not.toHaveBeenCalled();
      expect(processor).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      process.exitCode = previous;
    }
  },
);

it.each([
  { args: [], env: { NODE_ENV: "production" }, reason: "development mode" },
  { args: ["--compare"], env: {}, reason: "Use --market" },
  { args: ["--observations", "--live"], env: {}, reason: "Use --market" },
  { args: ["--live"], env: {}, reason: "SIGNUM_RESEARCH_LIVE=1" },
  { args: [], env: { DEMO_MODE: "true" }, reason: "real data provider" },
])("rejects $reason violations before HTTP", ({ args, env, reason }) => {
  const result = run(args, "none", env);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(reason);
});

it.each(["single_user_development", "internal_team"])(
  "finishes local verification without external AI under unacknowledged %s",
  (scope) => {
    const result = run(["--live", "--summary"], "bars", {
      SIGNUM_RESEARCH_LIVE: "1",
      MARKET_DATA_LICENSE_SCOPE: scope,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("signum_surface_or_acknowledgement");
    expect(result.stdout).toContain("verified_market_observations");
    expect(result.stdout).toContain('"modelCalls":0');
    expect(result.stdout).toContain('"authorizedContext":[]');
  },
);

it("shows local prices and independently checked measurements without invoking a model", () => {
  const result = run([], "bars", { SIGNUM_RESEARCH_LIVE: "1" });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain('"market":"NVDA"');
  expect(result.stdout).toContain('"price":105.25');
  expect(result.stdout).toContain('"kind":"relative_to_spy_pp"');
  expect(result.stdout).toContain('"node":"Verify"');
  expect(result.stdout).toContain('"catalyst":"unavailable"');
  expect(result.stdout).toContain('"aiBlockReason":"signum_surface_or_acknowledgement"');
  expect(result.stdout).not.toMatch(/FollowUp|SynthesisModel|CatalystModel/);
});

it("shows verified local ratios without authorizing them or exposing prices, shares or bar IDs", () => {
  const result = run(["--observations"], "bars");
  expect(result.status, result.stderr).toBe(0);
  const report = JSON.parse(result.stdout.trim().split("\n").at(-1)!);
  expect(report.localObservations).toContainEqual(
    expect.objectContaining({ kind: "return_pct", value: 5.25, unit: "percent" }),
  );
  expect(report.authorizedContext).toEqual([]);
  expect(report.modelCalls).toBe(0);
  expect(result.stdout).not.toMatch(/105\.25|1234567|bar-[a-f0-9]+|"price"/);
});

it("summarizes observations without prices, volume, bar IDs or model text", () => {
  const result = run(["--summary"], "bars");
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain("relative_to_spy_pp");
  expect(result.stdout).not.toMatch(/105\.25|1234567|bar-[a-f0-9]+|"price"|"value"/);
});

const acknowledged: NodeJS.ProcessEnv = {
  NODE_ENV: "development",
  SIGNUM_RESEARCH_LIVE: "1",
  MARKET_DATA_LICENSE_SCOPE: "internal_team",
  MARKET_DATA_LICENSE_ACKNOWLEDGED: "true",
};

it("fails explicitly on provider denial without printing errors or contacting a model", () => {
  const result = run(["--live"], "missing", acknowledged);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Missing eligible market prices");
  expect(result.stdout).toContain("provider_error");
});

it("runs local verification but blocks even token counting when only the operator has acknowledged", () => {
  const result = run(["--live", "--summary"], "bars", acknowledged);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("unconfirmed_provider_permission_for_openai");
  expect(result.stdout).toContain("verified_market_observations");
  expect(result.stdout).not.toMatch(/SynthesisModel|105\.25|1234567/);
});

// Simulate written permission in Vitest only. No CLI, env or account override.
it.each([
  "summary",
  "full",
  "missing_count",
  "other_project",
  "restricted_spy",
  "revoked",
  "fictional",
])("checks both OpenAI requests under a simulated personal grant (%s)", async (scenario) => {
  const summary = scenario === "summary";
  const env = marketSettings(directory, {
    ...acknowledged,
    MARKET_DATA_LICENSE_SCOPE: "single_user_development",
  });
  const config = settings.researchSettings(directory, acknowledged, "gpt-6.3-astra");
  vi.spyOn(settings, "marketSettings").mockReturnValue(env);
  vi.spyOn(settings, "researchSettings").mockReturnValue(config);
  const entries: ProcessingGrant[] = (["openai_count", "openai"] as const).map((destination) => ({
    reference: "test-only",
    provider: "alpaca",
    feed: "iex",
    latency: "realtime",
    interval: "1d",
    licenseScopeId: "alpaca:single_user_development",
    accountFingerprint: credentialFingerprint("alpaca", "test-id"),
    processorFingerprint: credentialFingerprint(
      "openai",
      scenario === "other_project" ? "different" : config.key!,
    ),
    revoked: false,
    validFrom: "2026-01-01",
    expiresAt: "2027-01-01",
    symbols: scenario === "restricted_spy" ? ["NVDA"] : ["NVDA", "SPY"],
    use: "personal_inference",
    application: "research_cli",
    destination,
    projection: marketProjection,
    retention: "store_false_default_monitoring_private_output",
  }));
  if (scenario === "missing_count") entries.shift();
  const grants = vi
    .spyOn(registry, "reviewedGrants")
    .mockReturnValue(scenario === "fictional" ? [] : entries);
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("SIGNUM_RESEARCH_LIVE", "1");
  vi.setSystemTime(new Date("2026-12-18T22:10:00Z"));
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const http = vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    if (init.redirect !== "error") throw new Error("Unexpected redirect policy");
    if (url.origin === "https://data.alpaca.markets") {
      const close = url.pathname.includes("NVDA") ? 105.25 : 102;
      return Response.json({
        bars: [17, 18].map((day) => ({
          t: "2026-12-" + day + "T05:00:00Z",
          o: 100,
          h: 110,
          l: 99,
          c: day === 17 ? 100 : close,
          v: 1234567,
        })),
      });
    }
    if (url.pathname.endsWith("/input_tokens")) {
      if (scenario === "revoked") grants.mockReturnValue([]);
      return Response.json({ input_tokens: 240 });
    }
    const text = JSON.stringify({
      result: { kind: "abstain", missingInformation: ["Need more context"] },
    });
    return Response.json({
      status: "completed",
      usage: { input_tokens: 240, output_tokens: 20 },
      output: [{ type: "message", content: [{ type: "output_text", text }] }],
    });
  });
  vi.stubGlobal("fetch", http);
  const exitCode = process.exitCode;
  try {
    await runMarket(
      scenario === "fictional"
        ? ["--fictional", "--live"]
        : ["--symbol", "NVDA", "--live", ...(summary ? ["--summary"] : [])],
    );
    if (scenario === "missing_count" || scenario === "other_project" || scenario === "revoked") {
      expect(process.exitCode).toBe(1);
      if (scenario === "revoked") {
        expect(log.mock.calls.flat().join(" ")).toContain("permission_denied");
        expect(log.mock.calls.flat().join(" ")).toContain('"reservedUsd":0');
      }
      expect(
        http.mock.calls
          .filter(([url]) => url.startsWith("https://api.openai.com"))
          .map(([url]) => url),
      ).toEqual(scenario === "revoked" ? ["https://api.openai.com/v1/responses/input_tokens"] : []);
      return;
    }
    expect(process.exitCode).toBe(exitCode);
  } finally {
    process.exitCode = exitCode;
  }
  if (scenario === "fictional") {
    expect(http).toHaveBeenCalledTimes(2);
    expect(String(http.mock.calls[0][1].body)).toContain("fictional_prices");
    expect(String(http.mock.calls[1][1].body)).not.toMatch(/NVDA|test-market-secret/);
    return;
  }
  const calls = http.mock.calls.slice(2);
  expect(calls.map(([url]) => url)).toEqual([
    "https://api.openai.com/v1/responses/input_tokens",
    "https://api.openai.com/v1/responses",
  ]);
  const requests = calls.map(([, init]) => {
    expect(init.headers).toMatchObject({ Authorization: "Bearer test-model-secret" });
    const body = String(init.body);
    expect(body).not.toMatch(
      /volume_shares|change_usd|sma_20_session_usd|105\.25|1234567|bar-|QFLX|VTRX|news-1|test-market-secret|test-model-secret|unrelated-secret/,
    );
    return JSON.parse(body);
  });
  expect(requests[0]).toMatchObject({ model: "gpt-6.3-astra", tools: [] });
  if (scenario === "restricted_spy") {
    expect(requests[0].input).not.toMatch(/SPY|spy_return_pct|relative_to_spy_pp/);
    expect(requests[0].input).toContain("intraday_return_pct");
  } else expect(requests[0].input).toContain("relative_to_spy_pp");
  expect(requests[0].input).toContain("NVDA");
  expect(requests[1]).toMatchObject({ ...requests[0], store: false });
  const output = log.mock.calls.flat().join("\n");
  expect(output).toContain('"modelReview":"abstained"');
  expect(output).toContain('"modelCalls":1');
  expect(output).not.toMatch(/CatalystModel|FollowUp|test-market-secret|test-model-secret/);
  if (summary) expect(output).not.toMatch(/Need more context|105\.25|1234567|"response"|"value"/);
  else expect(output).toContain('"response":"abstain"');
});

it.each(["rich", "legacy", "wrong_key", "restricted_spy", "stale_spy", "revoked", "team"])(
  "isolates the paired Massive technical grant (%s)",
  async (scenario) => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("SIGNUM_RESEARCH_LIVE", "1");
    vi.stubEnv("VERCEL", undefined);
    vi.setSystemTime(new Date("2026-12-19T06:00:00Z"));
    const env = marketSettings(directory, {
      ...acknowledged,
      MASSIVE_API_KEY: "mock-massive",
      MARKET_DATA_LICENSE_SCOPE: scenario === "team" ? "internal_team" : "single_user_development",
    });
    const config = settings.researchSettings(directory, acknowledged, "gpt-6.3-astra");
    vi.spyOn(settings, "marketSettings").mockReturnValue(env);
    vi.spyOn(settings, "researchSettings").mockReturnValue(config);
    const grants: ProcessingGrant[] = (["openai_count", "openai"] as const).map((destination) => ({
      reference: "simulated-eod",
      provider: "massive",
      feed: "eod",
      latency: "eod",
      interval: "1d",
      licenseScopeId: "massive:" + env.MARKET_DATA_LICENSE_SCOPE,
      accountFingerprint: credentialFingerprint(
        "massive",
        scenario === "wrong_key" ? "another" : env.MASSIVE_API_KEY!,
      ),
      processorFingerprint: credentialFingerprint("openai", config.key!),
      revoked: false,
      validFrom: "2026-12-19",
      expiresAt: "2026-12-20",
      symbols: scenario === "restricted_spy" ? ["NVDA"] : ["NVDA", "SPY"],
      use: "personal_inference",
      application: "research_cli",
      destination,
      projection: scenario === "legacy" ? marketProjection : massiveTechnicalProjection,
      retention: "store_false_default_monitoring_private_output",
    }));
    const registrySpy = vi.spyOn(registry, "reviewedGrants").mockReturnValue(grants);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const sent: string[] = [];
    let turns = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit) => {
        const url = new URL(input);
        if (url.origin === "https://api.massive.com") {
          const ticker = url.pathname.split("/")[4];
          const results = Array.from({ length: 40 }, (_, i) => new Date(Date.UTC(2026, 10, 9 + i)))
            .filter(
              (d) =>
                d.getUTCDay() % 6 &&
                d.getUTCDate() !== 26 &&
                !(
                  scenario === "stale_spy" &&
                  ticker === "SPY" &&
                  d.toISOString().startsWith("2026-12-18")
                ),
            )
            .map((d, i) => ({
              t: d.getTime() + (d.toISOString().slice(0, 10) >= "2026-12-07" ? 2 : 5) * 3600000,
              o: 101,
              h: 150,
              l: 98,
              c: 100 + (ticker === "SPY" ? i % 3 : i),
              v: 1234567 + i,
            }));
          return Response.json({ ticker, adjusted: true, results });
        }
        sent.push(String(init.body));
        if (url.pathname.endsWith("input_tokens")) {
          if (scenario === "revoked") registrySpy.mockReturnValue([]);
          return Response.json({ input_tokens: 2000 });
        }
        const call = {
          type: "function_call",
          name: "compareBenchmarkPerformance",
          arguments: JSON.stringify({ symbol: "NVDA" }),
        };
        const message = {
          type: "message",
          content: [
            {
              type: "output_text",
              text: JSON.stringify({
                result: {
                  kind: "abstain",
                  missingInformation: ["Longer trend confirmation is missing."],
                },
              }),
            },
          ],
        };
        return Response.json({
          status: "completed",
          usage: { input_tokens: 2000, output_tokens: 60 },
          output: [turns++ ? message : call],
        });
      }),
    );
    const before = process.exitCode;
    try {
      await runMarket([
        "--symbol",
        "NVDA",
        "--provider",
        "massive",
        "--live",
        "--context",
        "rich",
        "--explain",
      ]);
      const output = log.mock.calls.flat().join("\n");
      if (scenario !== "rich") {
        expect(process.exitCode).toBe(1);
        expect(sent).toHaveLength(scenario === "revoked" ? 1 : 0);
        return;
      }
      expect(process.exitCode, output).toBe(before);
      expect(sent).toHaveLength(4);
      for (const body of sent) {
        expect(body).not.toMatch(
          /kaggle|retrospective study|volume_shares|change_usd|sma_20_session_usd|bar-|mock-massive|test-model-secret|1234567/,
        );
        expect(body).toContain("latest released");
        expect(body).toContain("relative_to_spy_5_session_pp");
      }
      expect(JSON.parse(sent[1])).toMatchObject({
        model: "gpt-6.3-astra",
        store: false,
        max_output_tokens: 4096,
        prompt_cache_options: { mode: "explicit" },
      });
      expect(JSON.parse(sent[0]).input).not.toContain("spy_beta_21_session");
      expect(JSON.parse(sent[2]).input).toContain("spy_beta_21_session");
      expect(output).toContain('"eligibility":"current_only"');
      expect(output).toContain('"modelReview":"abstained"');
      expect(output).toContain('"tools":["compareBenchmarkPerformance"]');
      expect(output).toContain("Longer trend confirmation is missing.");
    } finally {
      process.exitCode = before;
    }
  },
);
