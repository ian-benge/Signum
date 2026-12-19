import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET as getMove } from "./move/route";
import { GET as getRisk } from "./book-risk/route";
import { GET as getDigest } from "./digest/route";
import { POST as ask } from "./ask/route";
import { GET as search } from "../news/route";
import { resetDeskIntelMemory } from "@/lib/desk-intel/service";
import { resetRateLimits } from "@/lib/desk-intel/rate-limit";
import { sampleEvidencePack } from "@/lib/desk-intel/scenario";
import { compileBookRisk } from "@/lib/desk-intel/compile";
import type { AiStructuredRequest } from "@/lib/providers/types";

const { dispatch, load, find } = vi.hoisted(() => ({
  dispatch: vi.fn(),
  load: vi.fn(),
  find: vi.fn(),
}));
vi.mock("@/lib/env", () => ({
  getEnv: () => ({
    NODE_ENV: "development",
    GOOGLE_GENERATIVE_AI_API_KEY: "stub",
    DESK_INTEL_IN_FIXTURES: true,
  }),
}));
vi.mock("@/lib/auth/authorize", () => ({
  requirePermission: async () => ({
    id: "example-member",
    firmId: "example-firm",
    role: "member",
  }),
}));
vi.mock("@/lib/desk-intel/context", () => ({ loadDeskPack: load }));
vi.mock("@/lib/ai/gemini-adapter", () => ({
  GeminiProvider: class {
    generateStructured = dispatch;
  },
}));
vi.mock("@/lib/desk-intel/store", () => ({
  firmIdFor: (id: string) => id,
  loadBrief: async () => null,
  recordUsage: async () => {},
  saveBrief: async () => {},
}));
vi.mock("@/lib/intelligence/service", () => ({
  searchIntelligence: find,
  coverageFromCollections: () => [],
  quotesFromMarketCache: () => [],
}));
vi.mock("@/lib/watchlists/store", () => ({
  listStoredWatchlists: async () => ({ lists: [] }),
  listStoredSectors: async () => ({ sectors: [] }),
}));
vi.mock("@/lib/dev/live-data", () => ({ localLiveEnabled: () => false }));

const pack = sampleEvidencePack();
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Unexpected network access");
    }),
  );
  load.mockResolvedValue(pack);
  find.mockImplementation(async (_env, _raw, _options, context) => ({
    events: [],
    moves: [],
    parsed: context.parsed,
    bundle: { gaps: [], sources: [], stale: false },
  }));
  dispatch.mockImplementation(async (request: AiStructuredRequest<unknown>) => {
    const data =
      request.task === "query_parse"
        ? {
            intent: "why_moving",
            eventTypes: ["guidance"],
            themes: [],
            timeWindow: "today",
            materialOnly: true,
          }
        : request.task === "book_risk"
          ? {
              unexplained_move: "Did peers react at the same time?",
              catalyst: "What does the primary filing say?",
              concentration: "Which positions share a driver?",
              gap: "Can missing data be checked?",
            }
          : {
              interpretation:
                "If orders strengthen, capacity could still constrain deliveries.",
              question: "Did other issuers report similar demand?",
            };
    return {
      data: request.fixture ?? data,
      providerName: "gemini",
      model: "test",
      latencyMs: 1,
    };
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  resetDeskIntelMemory();
  resetRateLimits();
});

it("runs the authenticated Desk routes using real orchestration, caches the overlay and keeps facts local", async () => {
  const request = (path: string) =>
    new Request("http://example.test/api/" + path);
  const readMove = async () =>
    (await getMove(request("intel/move?ticker=IREN"))).json();
  const move = await readMove();
  const cached = await readMove();
  const risk = await (await getRisk(request("intel/book-risk"))).json();
  const digest = await (await getDigest(request("intel/digest"))).json();
  const question =
    "Why is IREN moving despite weaker forecasts today? restricted-marker";
  const answer = await (
    await ask(
      new Request(request("intel/ask"), {
        method: "POST",
        body: JSON.stringify({ question }),
      }),
    )
  ).json();
  const news = await (
    await search(
      request("news?freshness=cached&q=" + encodeURIComponent(question)),
    )
  ).json();
  expect([move, risk, digest, answer].map((x) => x.method)).toEqual([
    "model",
    "model",
    "model",
    "model",
  ]);
  expect([move.cached, cached.cached]).toEqual([false, true]);
  expect(risk.data.items).toEqual(compileBookRisk(pack).items);
  expect(dispatch).toHaveBeenCalledTimes(5);
  const outgoing = dispatch.mock.calls.map(([req]) => req.userPrompt).join(" ");
  expect(outgoing).not.toMatch(
    /IREN|NVDA|example-member|restricted-marker|1200|6\.4|demo.news|src-iren/,
  );
  expect(news.interpretation).toEqual({ method: "model", warnings: [] });
  expect(news.parsed).toMatchObject({
    whyTicker: "IREN",
    materialOnly: true,
    eventTypes: ["guidance"],
  });
  expect(risk.data.commentary).toContain("Which positions share a driver?");
  expect(move.data.whyItMatters).toContain(
    "capacity could still constrain deliveries",
  );
});
