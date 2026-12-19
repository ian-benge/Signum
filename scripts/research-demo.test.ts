import { spawnSync } from "node:child_process";
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { researchSettings } from "./research-env";

// On a cold parallel run, TypeScript CLI startup can exceed Vitest's default.
// Let the child process's own 20-second deadline report a hung command first.
vi.setConfig({ testTimeout: 25_000 });

const fixtureKey = "fixture-research-credential";
const cli = fileURLToPath(new URL("./research-demo.ts", import.meta.url));
const tsconfig = fileURLToPath(new URL("../tsconfig.json", import.meta.url));
let directory: string;
let envFile: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "signum-research-"));
  envFile = join(directory, ".env.development.local");
  writeFileSync(
    envFile,
    [`OPENAI_RESEARCH_API_KEY="${fixtureKey}"`, "SIGNUM_RESEARCH_LIVE=1"].join("\n"),
  );
});

afterEach(() => {
  unlinkSync(envFile);
  rmdirSync(directory);
});

function run(
  scenario: string,
  optIn?: string,
  args: string[] = [],
  mode: NodeJS.ProcessEnv["NODE_ENV"] = "test",
) {
  // Replace fetch before importing the CLI. Any unexpected request fails locally.
  const preload = `
    globalThis.fetch = async (url, init) => {
      if (${JSON.stringify(scenario)} !== "--live" || process.env.SIGNUM_RESEARCH_LIVE !== "1") {
        process.exit(99);
      }
      if (init.headers.Authorization !== "Bearer " + ${JSON.stringify(fixtureKey)}) {
        return new Response(null, { status: 401 });
      }
      if (url === "https://api.openai.com/v1/responses/input_tokens") {
        return Response.json({ input_tokens: 120 });
      }
      if (url !== "https://api.openai.com/v1/responses") process.exit(99);
      const answer = { result: { kind: "abstain", missingInformation: ["Need more evidence", "secret bearer private"] } };
      return Response.json({
        status: "completed", usage: { input_tokens: 120, output_tokens: 25 },
        output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(answer) }] }],
      });
    };
  `;
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(OPENAI_|SIGNUM_RESEARCH_LIVE$)/i.test(name)),
  );
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      import.meta.resolve("tsx"),
      "--import",
      "data:text/javascript," + encodeURIComponent(preload),
      cli,
      scenario,
      ...args,
    ],
    {
      cwd: directory,
      encoding: "utf8",
      timeout: 20000,
      env: { ...env, TSX_TSCONFIG_PATH: tsconfig, NODE_ENV: mode, SIGNUM_RESEARCH_LIVE: optIn },
    },
  );
  if (result.error) throw result.error;
  expect(result.stdout + result.stderr).not.toContain(fixtureKey);
  return result;
}

it("prefers shell settings and leaves the caller's environment unchanged", () => {
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", OPENAI_RESEARCH_API_KEY: "shell-fixture" };
  const before = { ...env };
  expect(researchSettings(directory, env).key).toBe("shell-fixture");
  expect(env).toEqual(before);
});

it.each(["OPENAI_DESK_INTEL_API_KEY", "OPENAI_HEATMAP_API_KEY"])(
  "refuses a local research credential shared with %s",
  (name) => {
    const env: NodeJS.ProcessEnv = { NODE_ENV: "test", [name]: fixtureKey };
    expect(researchSettings(directory, env).key).toBeUndefined();
  },
);

it("checks local credential availability without contacting OpenAI", () => {
  const result = run("--check-env", "1");
  expect(result.status).toBe(0);
  expect(result.stdout.trim()).toBe("Dedicated research API key is available.");
});

it("ignores live opt-in stored in the local credential file", () => {
  const result = run("--live");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("requires SIGNUM_RESEARCH_LIVE=1");
});

it("uses the mock path with a live flag in the shell but no live CLI switch", () => {
  const result = run("--model", "1");
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('"provider":"mock"');
});

it("does not turn misplaced market switches into paid synthetic research", () => {
  const result = run("--live", "1", ["--market", "--symbol", "NVDA"], "development");
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("Use --market");
});

it("loads the local key for an opted-in live run against stubbed fetch", () => {
  const result = run("--live", "1");
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('"provider":"openai"');
  expect(result.stdout).toContain('"status":"abstained"');
});

it("requires development for the comparison even with a live switch", () => {
  const result = run("--live", "1", ["--compare", "--diagnostics"], "production");
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("requires NODE_ENV=development");
});

it.each([
  ["production", ["--diagnostics", "--explain"]],
  ["development", []],
] as const)(
  "keeps the trace restricted without both development and diagnostics (case %#)",
  (mode, args) => {
    const result = run("--live", "1", [...args], mode);
    expect(result.status).toBe(0);
    expect(result.stdout).not.toMatch(/Need more evidence|secret bearer|diagnostic|systemPrompt/);
  },
);

it("compares both models on both fixtures using local stubs, with cumulative accounting and filtered previews", () => {
  const result = run("--live", "1", ["--compare", "--diagnostics"], "development");
  expect(result.status).toBe(0);
  expect(result.stdout).not.toContain("secret bearer");
  const rows = result.stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  const summaries = rows.filter((row) => row.total);
  expect(summaries.map((row) => [row.model, row.scenario])).toEqual([
    ["gpt-6-luna", "existing"],
    ["gpt-6-luna", "missing-news"],
    ["gpt-6.3-astra", "existing"],
    ["gpt-6.3-astra", "missing-news"],
  ]);
  expect(summaries.at(-1).total).toMatchObject({
    modelCalls: 4,
    inputTokens: 480,
    outputTokens: 100,
    estimatedNanoUsd: 3969000,
  });
  expect(rows.filter((row) => row.response)).toEqual(
    Array(4).fill({
      response: "abstain",
      missing: ["Need more evidence", "[redacted]"],
    }),
  );
}, 30000);
