import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/desk-intel/rate-limit";

const getNewsDigest = vi.hoisted(() => vi.fn());
const user = {
  id: "user-1",
  email: "member@example.com",
  role: "member",
  firmId: "a0000000-0000-4000-8000-000000000001",
};

vi.mock("@/lib/env", () => ({
  getEnv: () => ({ NODE_ENV: "test", DESK_INTEL_ENABLED: true }),
}));

vi.mock("@/lib/auth/authorize", () => ({
  requirePermission: vi.fn(async () => user),
}));

vi.mock("@/lib/desk-intel/service", () => ({
  getNewsDigest,
  rulesOnlyFromRequest: (request: Request) =>
    new URL(request.url).searchParams.get("rules") === "1",
}));

import { GET } from "./route";

const envelope = {
  kind: "news_digest",
  subject: "NVDA,META",
  method: "rules",
  model: null,
  providerName: null,
  promptVersion: "news_digest@v3",
  evidenceHash: "abc",
  generatedAt: "2026-08-15T18:00:00.000Z",
  cached: false,
  warnings: [],
  sources: [],
  data: {
    headline: "Filtered digest",
    bullets: [],
    clusters: [],
    unresolvedQuestions: [],
  },
};

describe("news digest API", () => {
  beforeEach(() => {
    resetRateLimits();
    getNewsDigest.mockReset();
    getNewsDigest.mockResolvedValue(envelope);
  });

  it("passes the complete canonical headline filter set to the service", async () => {
    const response = await GET(
      new Request(
        "http://localhost/api/intel/digest?q=AI%20power&ticker=nvda,META,NVDA&type=filing,unknown&theme=Power&material=1&window=This%20Week&rules=1",
      ),
    );

    expect(response.status).toBe(200);
    expect(getNewsDigest).toHaveBeenCalledWith(
      user,
      {
        query: "AI power",
        tickers: ["NVDA", "META"],
        eventTypes: ["filing"],
        themes: ["power"],
        materialOnly: true,
        window: "this week",
      },
      expect.objectContaining({ rulesOnly: true }),
    );
  });
});
