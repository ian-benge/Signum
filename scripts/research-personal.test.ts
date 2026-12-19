import { mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reviewedGrants, withPersonalEodReview } from "../src/lib/ai/reviewed-grants";
import { resetUsageStore } from "../src/lib/market-data/usage";
import { runPersonalEod } from "./research-market";

const question = vi.hoisted(() => vi.fn());
vi.mock("node:readline/promises", () => ({
  createInterface: () => ({ question, close: vi.fn() }),
}));

const testKey = "sk-proj-fixture-only";
const model = "gpt-6.3-astra";
const metadata = () =>
  Response.json({ id: model }, { headers: { "openai-project": "proj_localfixture" } });
let directory: string;
let previous: typeof process.exitCode;
const terminals = [process.stdin, process.stdout].map((stream) => ({
  stream,
  descriptor: Object.getOwnPropertyDescriptor(stream, "isTTY"),
}));

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "signum-eod-"));
  previous = process.exitCode;
  vi.spyOn(process, "cwd").mockReturnValue(directory);
  for (const { stream } of terminals)
    Object.defineProperty(stream, "isTTY", { value: true, configurable: true });
  vi.stubEnv("CI", undefined);
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("SIGNUM_RESEARCH_LIVE", "1");
  vi.stubEnv("MARKET_DATA_LICENSE_SCOPE", "single_user_development");
  vi.stubEnv("MARKET_DATA_LICENSE_ACKNOWLEDGED", "true");
  vi.stubEnv("DEMO_MODE", "false");
  vi.stubEnv("MASSIVE_API_BASE_URL", "https://api.massive.com");
  vi.stubEnv("MASSIVE_API_KEY", "massive-fixture-key");
  vi.stubEnv("OPENAI_RESEARCH_API_KEY", testKey);
  vi.stubEnv("OPENAI_RESEARCH_TECHNICAL_MODEL", model);
  vi.stubEnv("OPENAI_RESEARCH_SYNTHESIS_MODEL", model);
  vi.setSystemTime(new Date("2026-12-19T06:00:00Z"));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValueOnce(metadata()));
  question.mockReset().mockResolvedValue("AUTHORIZE NVDA");
});

afterEach(() => {
  process.exitCode = previous;
  vi.restoreAllMocks();
  for (const { stream, descriptor } of terminals) {
    if (descriptor) Object.defineProperty(stream, "isTTY", descriptor);
    else Reflect.deleteProperty(stream, "isTTY");
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetUsageStore();
  const out = join(directory, ".signum", "private");
  if (readdirSync(directory).includes(".signum")) {
    for (const name of readdirSync(out)) unlinkSync(join(out, name));
    rmdirSync(out);
    rmdirSync(join(directory, ".signum"));
  }
  rmdirSync(directory);
});

it.each([
  "production",
  "hosted",
  "team",
  "unacknowledged",
  "no-terminal",
  "wrong-model",
  "wrong-symbol",
])("denies %s before metadata or evidence traffic", async (mode) => {
  if (mode === "production") vi.stubEnv("NODE_ENV", "production");
  if (mode === "hosted") vi.stubEnv("VERCEL", "1");
  if (mode === "team") vi.stubEnv("MARKET_DATA_LICENSE_SCOPE", "internal_team");
  if (mode === "unacknowledged") vi.stubEnv("MARKET_DATA_LICENSE_ACKNOWLEDGED", "false");
  if (mode === "no-terminal")
    Object.defineProperty(process.stdin, "isTTY", { value: false, configurable: true });
  if (mode === "wrong-model") vi.stubEnv("OPENAI_RESEARCH_TECHNICAL_MODEL", "gpt-6-luna");
  await runPersonalEod([mode === "wrong-symbol" ? "SPY" : "NVDA"]);
  expect(process.exitCode).toBe(1);
  expect(fetch).not.toHaveBeenCalled();
  expect(question).not.toHaveBeenCalled();
});

it("requires the verified project and the exact per-issuer confirmation", async () => {
  question.mockResolvedValue("");
  await expect(runPersonalEod(["NVDA"])).rejects.toThrow(/cancelled/);
  expect(question.mock.calls[0][0]).toContain("xture");
  expect(question.mock.calls[0][0]).not.toContain("proj_localfixture");
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ id: model }));
  await expect(runPersonalEod(["NVDA"])).rejects.toThrow(/verify/);
  expect(question).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(reviewedGrants()).toEqual([]);
});

it("isolates the review and revokes even detached tasks on error", async () => {
  let resume!: () => void;
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  let later!: Promise<number>;
  const run = withPersonalEodReview("NVDA", "market-fixture", testKey, async () => {
    const active = reviewedGrants();
    expect(active.map((g) => g.destination)).toEqual(["openai_count", "openai"]);
    expect(active[0].symbols).toEqual(["NVDA", "SPY"]);
    expect(Object.isFrozen(active[0])).toBe(true);
    later = wait.then(() => reviewedGrants().length);
    throw new Error("stop invocation");
  });
  expect(reviewedGrants()).toEqual([]);
  await expect(run).rejects.toThrow("stop invocation");
  resume();
  expect(await later).toBe(0);
  expect(reviewedGrants()).toEqual([]);
});

it.each([
  "outperform",
  "underperform",
  "neutral",
  "abstain",
  "disagreement",
  "expired",
  "missing-spread",
])("runs the personal CLI and verifies %s on the same frozen evidence", async (mode) => {
  const calls: string[] = [];
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === "https://api.massive.com") {
      const ticker = url.pathname.split("/")[4];
      const results = Array.from({ length: 40 }, (_, i) => new Date(Date.UTC(2026, 10, 9 + i)))
        .filter((d) => d.getUTCDay() % 6 && d.getUTCDate() !== 26)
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
    calls.push(url.pathname);
    const req = JSON.parse(String(init?.body));
    expect(req.instructions).toContain("outperform, underperform and neutral");
    expect(req.instructions).not.toMatch(
      /apparent opportunity|original falsifiable|challenge the tentative/,
    );
    if (url.pathname.endsWith("input_tokens")) {
      if (mode === "expired") vi.setSystemTime(new Date("2026-12-19T06:10:00Z"));
      return Response.json({ input_tokens: 3000 });
    }
    const context = JSON.parse(req.input.split("\n")[2]);
    const observations = context.observations.filter((o: { kind: string }) =>
      [
        "return_pct",
        mode === "missing-spread" ? "return_5_session_pct" : "relative_to_spy_pp",
      ].includes(o.kind),
    );
    const technical = req.text.format.name === "technical";
    const stance = mode === "abstain" ? "neutral" : mode === "disagreement" ? "outperform" : mode;
    const result = technical
      ? {
          kind: "assessment",
          stance: mode === "missing-spread" || mode === "disagreement" ? "underperform" : stance,
          horizonSessions: 5,
          observations,
          factualClaims: [],
          interpretation: "Compare relative persistence with reversal.",
          competingExplanations: ["A reversal could erase the move."],
          missingInformation: [],
        }
      : mode === "abstain"
        ? { kind: "abstain", missingInformation: ["Participation is unavailable."] }
        : {
            kind: "hypothesis",
            stance,
            observations,
            factualClaims: [],
            title: "Relative behavior",
            category: "Trend",
            securities: ["NVDA", "SPY"],
            inference: {
              mechanism: "Relative behavior may persist.",
              evidenceIds: observations.flatMap((o: { evidenceIds: string[] }) => o.evidenceIds),
            },
            prediction: {
              direction:
                mode === "neutral"
                  ? "Spread stays within the magnitude of the last daily spread."
                  : stance + " SPY.",
              timeframe: { count: 5, unit: "sessions" },
            },
            counterarguments: ["The trend could change."],
            risks: ["Volatility could rise."],
            missingInformation: [],
            invalidationConditions: ["Terminal relative return leaves the predicted range."],
          };
    return Response.json({
      status: "completed",
      usage: { input_tokens: 3000, output_tokens: 144 },
      output: [
        { type: "message", content: [{ type: "output_text", text: JSON.stringify({ result }) }] },
      ],
    });
  });
  await runPersonalEod(["NVDA"]);
  expect(reviewedGrants()).toEqual([]);
  if (mode === "expired" || mode === "missing-spread") {
    expect(process.exitCode).toBe(1);
    expect(calls).toHaveLength(mode === "expired" ? 1 : 2);
    expect(readdirSync(directory)).toHaveLength(0);
    return;
  }
  expect(process.exitCode).toBe(previous);
  expect(calls).toHaveLength(4);
  const dir = join(directory, ".signum", "private");
  const files = readdirSync(dir);
  expect(files).toHaveLength(1);
  const text = readFileSync(join(dir, files[0]), "utf8");
  expect(text).not.toMatch(/massive-fixture-key|sk-proj|proj_localfixture|bar-[a-f0-9]+/);
  const data = JSON.parse(text);
  expect(data.assessment.competingExplanations).toHaveLength(1);
  expect(data.technicalCompletedAt).toBeTruthy();
  expect(data.synthesisCompletedAt).toBeTruthy();
  if (mode === "abstain") {
    expect(data.result.kind).toBe("abstain");
    expect(data.timing).toBeNull();
  } else {
    expect(data.assessment.stance).toBe(mode === "disagreement" ? "underperform" : mode);
    expect(data.result.stance).toBe(mode === "disagreement" ? "outperform" : mode);
    expect(data.result.counterarguments).toHaveLength(1);
    expect(data.timing.executablePerformance).toBe(false);
    expect(data.timing.simulatedExecutionPrice).toBeNull();
    expect(data.timing.evaluationEndpoint).toBe("2026-12-28T21:00:00.000Z");
  }
});
