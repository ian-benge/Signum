import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "@/lib/env";
import { buildEvidencePack } from "./evidence";
import { sampleEvidencePack } from "./scenario";
import {
  askDesk,
  getBookRisk,
  getScheduledDeskIntel,
  getSessionBrief,
  resetDeskIntelMemory,
} from "./service";

const { generate, loadBrief, saveBrief, recordUsage } = vi.hoisted(() => ({
  generate: vi.fn(),
  loadBrief: vi.fn(),
  saveBrief: vi.fn(),
  recordUsage: vi.fn(),
}));
vi.mock("@/lib/api/http", () => ({ fixturesEnabled: () => false }));
vi.mock("@/lib/ai/orchestration", () => ({
  AiOrchestration: class {
    canProcess = () => true;
    generateStructured = generate;
  },
}));
vi.mock("./store", () => ({
  firmIdFor: (firmId: string) => firmId,
  loadBrief,
  saveBrief,
  recordUsage,
}));
vi.mock("./context", () => ({ loadDeskPack: vi.fn() }));
vi.mock("@/lib/intelligence/service", () => ({ searchIntelligence: vi.fn() }));

const env = { NODE_ENV: "development", ANTHROPIC_API_KEY: "mock" } as Env;
const user = {
  id: "member-a",
  email: "member@example.com",
  role: "member" as const,
  displayName: null,
  firmId: "firm-1",
  isDemo: false,
};

describe("scoped Desk Intel generation", () => {
  const pack = sampleEvidencePack();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(pack.asOf));
    vi.resetAllMocks();
    resetDeskIntelMemory();
    generate.mockImplementation(async ({ fixture }) => ({
      model: "mock-model",
      providerName: "mock-provider",
      data: fixture,
      usageEvents: [{ ok: true, inputTokens: 123, outputTokens: 12 }],
    }));
    loadBrief.mockResolvedValue(null);
  });

  afterEach(() => vi.useRealTimers());

  it("reuses validated scheduled results after a cold start and expires them", async () => {
    const first = await getScheduledDeskIntel(user.firmId, pack, env);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(first.map((row) => row.method)).toEqual(["rules", "model"]);
    expect(recordUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        inputTokens: 123,
        metadata: expect.objectContaining({ scheduled: true }),
      }),
    );
    loadBrief.mockImplementation(async ({ kind }) =>
      first.find((row) => row.kind === kind),
    );
    resetDeskIntelMemory();
    vi.advanceTimersByTime(15 * 60_000);
    const next = await getScheduledDeskIntel(user.firmId, pack, env);
    expect(next.map((row) => row.cached)).toEqual([false, true]);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(saveBrief).toHaveBeenCalledTimes(3);
    expect(recordUsage).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(45 * 60_000);
    await getScheduledDeskIntel(user.firmId, pack, env);
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it("coalesces concurrent requests without delaying rules or suppressing refresh", async () => {
    await Promise.all(
      Array.from({ length: 8 }, () => getSessionBrief(user, { pack, env })),
    );
    const baseline = await getSessionBrief(user, {
      pack,
      env,
      rulesOnly: true,
    });
    expect(baseline.method).toBe("rules");
    expect(loadBrief).toHaveBeenCalledTimes(1);
    expect(saveBrief).toHaveBeenCalledTimes(1);
    await getSessionBrief(user, {
      pack,
      env,
      forceRefresh: true,
      forceModel: true,
    });
    expect(generate).not.toHaveBeenCalled();
    expect(saveBrief).toHaveBeenCalledTimes(2);
    expect(loadBrief).toHaveBeenCalledTimes(1);
  });

  it("aligns ask lookups and persisted hashes, partitioned by question, user and firm", async () => {
    const answer = await askDesk(user, " Why  is IREN moving? ", { pack, env });
    expect(loadBrief).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: answer.subject,
        evidenceHash: answer.evidenceHash,
      }),
    );
    expect(saveBrief).toHaveBeenCalledWith(user.firmId, answer, user.id);
    resetDeskIntelMemory();
    loadBrief.mockResolvedValueOnce(answer);
    expect(
      (await askDesk(user, "why is IREN moving?", { pack, env })).cached,
    ).toBe(true);
    await askDesk(user, "why is NVDA moving?", { pack, env });
    await askDesk({ ...user, id: "member-b" }, "why is IREN moving?", {
      pack,
      env,
    });
    await askDesk({ ...user, firmId: "firm-2" }, "why is IREN moving?", {
      pack,
      env,
    });
    expect(generate).toHaveBeenCalledTimes(4);
  });

  it("discards corrupt and wrong-version durable results", async () => {
    const original = await getSessionBrief(user, { pack, env });
    for (const change of [
      { data: {} },
      { promptVersion: "old" },
      { evidenceHash: "other" },
    ]) {
      resetDeskIntelMemory();
      loadBrief.mockResolvedValueOnce({ ...original, ...change });
      expect((await getSessionBrief(user, { pack, env })).cached).toBe(false);
    }
    expect(saveBrief).toHaveBeenCalledTimes(4);
  });

  it("does not generate an empty-book overlay, and scopes book results to the viewer", async () => {
    const empty = {
      ...pack,
      positions: [],
      inBookTickers: [],
      moves: [],
      identity: "empty",
    };
    expect((await getBookRisk(user, { pack: empty, env })).method).toBe(
      "rules",
    );
    expect(generate).not.toHaveBeenCalled();
    expect(recordUsage).not.toHaveBeenCalled();
    await getBookRisk(user, { pack, env });
    await getBookRisk({ ...user, id: "member-b" }, { pack, env });
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it("invalidates book results when P&L changes without a percentage change", async () => {
    const makePack = (dayPnl: number) =>
      buildEvidencePack({
        bundle: {
          events: [],
          headlines: [],
          moves: [],
          gaps: [],
          sources: [],
          fetchedAt: pack.asOf,
          stale: false,
        },
        inBookTickers: ["IREN"],
        positions: [{ ...pack.positions[0]!, dayPnl }],
      });
    const first = await getBookRisk(user, { pack: makePack(100), env });
    const second = await getBookRisk(user, { pack: makePack(101), env });
    expect(first.evidenceHash).not.toEqual(second.evidenceHash);
    expect(generate).toHaveBeenCalledTimes(2);
  });
});
