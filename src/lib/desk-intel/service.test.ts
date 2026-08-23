import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "@/lib/env";
import type { NewsDigestRequest } from "@/lib/intelligence/news-digest-request";
import { evidenceHash } from "./evidence";
import { sampleEvidencePack } from "./scenario";
import type { EvidencePack } from "./types";

const searchIntelligence = vi.hoisted(() => vi.fn());
const loadDeskPack = vi.hoisted(() => vi.fn());
const generateNewsDigest = vi.hoisted(() => vi.fn());
const loadBrief = vi.hoisted(() => vi.fn());
const saveBrief = vi.hoisted(() => vi.fn());
const recordUsage = vi.hoisted(() => vi.fn());

vi.mock("@/lib/intelligence/service", () => ({ searchIntelligence }));

vi.mock("./context", () => ({ loadDeskPack }));

vi.mock("./generate", () => ({
  generateAskAnswer: vi.fn(),
  generateBookRisk: vi.fn(),
  generateMoveNarrative: vi.fn(),
  generateNewsDigest,
  generateQueryInterpret: vi.fn(),
  generateSessionBrief: vi.fn(),
}));

vi.mock("./store", () => ({
  firmIdFor: (firmId?: string) => firmId ?? "firm-default",
  loadBrief,
  recordUsage,
  saveBrief,
}));

import { getNewsDigest, resetDeskIntelMemory } from "./service";

const env = {
  NODE_ENV: "test",
  NEXT_PUBLIC_APP_URL: "http://localhost:3000",
} as Env;

const user = {
  id: "user-1",
  email: "member@example.com",
  displayName: "Market Member",
  role: "member" as const,
  firmId: "firm-1",
  isDemo: false,
};

function digestEnvelope(pack: EvidencePack, subject: string) {
  return {
    kind: "news_digest" as const,
    subject,
    method: "rules" as const,
    model: null,
    providerName: null,
    promptVersion: "news_digest@v3",
    evidenceHash: evidenceHash(pack.identity),
    generatedAt: "2026-08-15T18:00:00.000Z",
    cached: false,
    warnings: [],
    sources: pack.sources,
    data: {
      headline: "Filtered digest",
      bullets: [],
      clusters: [],
      unresolvedQuestions: [],
    },
  };
}

describe("getNewsDigest", () => {
  beforeEach(() => {
    resetDeskIntelMemory();
    searchIntelligence.mockReset();
    loadDeskPack.mockReset();
    generateNewsDigest.mockReset();
    loadBrief.mockReset();
    saveBrief.mockReset();
    recordUsage.mockReset();

    const filteredEvents = [{ id: "filtered-event" }];
    searchIntelligence.mockResolvedValue({ events: filteredEvents });
    loadDeskPack.mockResolvedValue(sampleEvidencePack());
    loadBrief.mockResolvedValue(null);
    saveBrief.mockResolvedValue(undefined);
    generateNewsDigest.mockImplementation(
      async (pack: EvidencePack, options: { subject?: string }) =>
        digestEnvelope(pack, options.subject ?? "digest"),
    );
  });

  it("searches with every visible filter and scopes unrelated tape out of the digest", async () => {
    const request: NewsDigestRequest = {
      query: "AI power",
      tickers: ["IREN"],
      eventTypes: ["filing"],
      themes: ["semiconductors"],
      materialOnly: true,
      window: "this week",
    };

    await getNewsDigest(user, request, {
      env,
      forceRefresh: true,
      rulesOnly: true,
    });

    expect(searchIntelligence).toHaveBeenCalledWith(
      env,
      "AI power",
      expect.objectContaining({
        query: "AI power",
        tickers: ["IREN"],
        eventTypes: ["filing"],
        themes: ["semiconductors"],
        materialOnly: true,
        since: expect.any(String),
        until: expect.any(String),
        limit: 24,
      }),
      expect.objectContaining({ ingest: false }),
    );
    expect(loadDeskPack).toHaveBeenCalledWith(
      user,
      { events: [{ id: "filtered-event" }] },
      env,
    );
    const generatedPack = generateNewsDigest.mock.calls[0]?.[0] as EvidencePack;
    expect(generatedPack.moves.map((move) => move.ticker)).toEqual(["IREN"]);
    expect(generatedPack.attributionByTicker).toEqual({
      IREN: "confirmed_company",
    });
  });

  it("partitions cached digests by canonical filters even with identical evidence", async () => {
    const base: NewsDigestRequest = {
      query: "infrastructure update",
      tickers: [],
      eventTypes: [],
      themes: ["semiconductors"],
      materialOnly: false,
      window: "",
    };

    const first = await getNewsDigest(user, base, { env });
    const second = await getNewsDigest(
      user,
      { ...base, themes: ["power"] },
      { env },
    );
    const cached = await getNewsDigest(
      user,
      { ...base, themes: ["POWER"] },
      { env },
    );

    expect(generateNewsDigest).toHaveBeenCalledTimes(2);
    expect(first.evidenceHash).not.toBe(second.evidenceHash);
    expect(cached.evidenceHash).toBe(second.evidenceHash);
    expect(cached.cached).toBe(true);
  });
});
