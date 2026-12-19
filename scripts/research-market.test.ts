import { spawnSync } from "node:child_process";
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as policy from "../src/lib/research-engine/market-policy";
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
  { args: [], env: { NODE_ENV: "production" }, reason: "development mode" },
  { args: ["--compare"], env: {}, reason: "Use --market" },
  { args: ["--live"], env: {}, reason: "SIGNUM_RESEARCH_LIVE=1" },
  { args: ["--live"], env: { SIGNUM_RESEARCH_LIVE: "1" }, reason: "permissions" },
  {
    args: ["--live"],
    env: { SIGNUM_RESEARCH_LIVE: "1", MARKET_DATA_LICENSE_SCOPE: "internal_team" },
    reason: "permissions",
  },
  { args: [], env: { DEMO_MODE: "true" }, reason: "real data provider" },
])("rejects $reason violations before HTTP", ({ args, env, reason }) => {
  const result = run(args, "none", env);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(reason);
});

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
it.each([true, false])(
  "limits both OpenAI requests under a simulated grant (summary %s)",
  async (summary) => {
    const env = marketSettings(directory, acknowledged);
    const config = settings.researchSettings(directory, acknowledged, "gpt-6.3-astra");
    vi.spyOn(settings, "marketSettings").mockReturnValue(env);
    vi.spyOn(settings, "researchSettings").mockReturnValue(config);
    vi.spyOn(policy, "hasReviewedOpenAIGrant").mockReturnValue(true);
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
      if (url.pathname.endsWith("/input_tokens")) return Response.json({ input_tokens: 240 });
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
      await runMarket(["--symbol", "NVDA", "--live", ...(summary ? ["--summary"] : [])]);
      expect(process.exitCode).toBe(exitCode);
    } finally {
      process.exitCode = exitCode;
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
    expect(requests[0].input).toContain("relative_to_spy_pp");
    expect(requests[0].input).toContain("NVDA");
    expect(requests[1]).toMatchObject({ ...requests[0], store: false });
    const output = log.mock.calls.flat().join("\n");
    expect(output).toContain('"modelReview":"abstained"');
    expect(output).toContain('"modelCalls":1');
    expect(output).not.toMatch(/CatalystModel|FollowUp|test-market-secret|test-model-secret/);
    if (summary) expect(output).not.toMatch(/Need more context|105\.25|1234567|"response"|"value"/);
    else expect(output).toContain('"response":"abstain"');
  },
);
