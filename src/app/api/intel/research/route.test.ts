import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/desk-intel/rate-limit";
import { emptyBookImpact } from "@/lib/dashboard/book-impact";
import { POST } from "./route";

const { session, load, run, storage } = vi.hoisted(() => ({
  session: vi.fn(),
  load: vi.fn(),
  run: vi.fn(),
  storage: vi.fn(),
}));
vi.mock("@/lib/auth/session", async (original) => ({
  ...(await original<typeof import("@/lib/auth/session")>()),
  getSessionUser: session,
}));
vi.mock("@/lib/dev/live-data", () => ({ localLiveEnabled: () => false }));
vi.mock("@/lib/market-data/cache", () => ({
  getMarketDataCache: () => ({ getDashboardSnapshot: () => null }),
}));
vi.mock("@/lib/dashboard/book-impact-load", () => ({
  loadDashboardBookImpact: load,
}));
vi.mock("@/lib/desk-intel/research-service", () => ({ runResearch: run }));
vi.mock("@/lib/desk-intel/research-store", () => ({ researchStore: storage }));

const origin = "http://localhost:3001";
const admin = { id: "owner", role: "admin", firmId: "firm", isDemo: false };
const input = { action: "research", tickers: ["NVDA"], articles: [] };
const read = { action: "read", urls: [], tickers: ["NVDA"] };
function post(body: object, from = origin) {
  return POST(
    new Request(origin + "/api/intel/research", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: from },
      body: JSON.stringify(body),
    }),
  );
}
beforeEach(() => {
  session.mockResolvedValue(admin);
  storage.mockReturnValue("firm-store");
  load.mockResolvedValue(
    emptyBookImpact(null, {
      persistence: "supabase",
      openTickers: ["NVDA"],
      contributors: [
        {
          ticker: "NVDA",
          dayPercent: 3,
          side: "long",
          dayPnl: 12345,
          unexplained: true,
        },
      ],
    }),
  );
  run.mockResolvedValue({ usage: { requests: 0 } });
});
afterEach(() => {
  vi.resetAllMocks();
  resetRateLimits();
});

it("denies anonymous, member, demo and cross-origin generation before storage or holdings access", async () => {
  session
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...admin, role: "member" })
    .mockResolvedValueOnce({ ...admin, isDemo: true });
  expect((await post(input)).status).toBe(401);
  expect((await post(input)).status).toBe(403);
  expect((await post(input)).status).toBe(403);
  expect((await post(input, "https://other.test")).status).toBe(403);
  expect(load).not.toHaveBeenCalled();
  expect(storage).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

it("allows members to read only saved, firm-scoped evidence", async () => {
  session.mockResolvedValue({ ...admin, role: "member" });
  const response = await post(read);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(storage).toHaveBeenCalledWith("firm");
  expect(run).toHaveBeenCalledWith("firm-store", read);
  expect(load).not.toHaveBeenCalled();
  expect((await post({ ...read, articles: [] })).status).toBe(400);
});

it("takes moves from the authenticated admin's book, omits P&L and limits repeats", async () => {
  expect(
    (await post({ ...input, moves: [{ ticker: "ABC", percent: 99 }] })).status,
  ).toBe(400);
  expect((await post(input)).status).toBe(200);
  expect(load).toHaveBeenCalledWith(admin);
  expect(run).toHaveBeenCalledWith("firm-store", {
    action: "research",
    articles: [],
    moves: [{ ticker: "NVDA", percent: 3 }],
  });
  for (let i = 1; i < 12; i++) await post(input);
  const limited = await post(input);
  expect(limited.status).toBe(429);
  expect((await limited.json()).retryAfterSec).toBeGreaterThan(0);
});

it("rejects off-book lookups and includes small, unknown and option underlying moves", async () => {
  expect((await post({ ...input, tickers: ["ZZZZ"] })).status).toBe(409);
  load.mockResolvedValue(
    emptyBookImpact(null, {
      persistence: "supabase",
      openTickers: ["NVDA", "MSFT270115C00300000", "AMD"],
      contributors: [
        {
          ticker: "NVDA",
          dayPercent: 0.4,
          side: "short",
          dayPnl: -900,
          unexplained: false,
        },
      ],
    }),
  );
  expect(
    (await post({ ...input, tickers: ["SPY", "NVDA", "MSFT", "AMD"] })).status,
  ).toBe(200);
  expect(run).toHaveBeenCalledWith("firm-store", {
    action: "research",
    articles: [],
    moves: [
      { ticker: "SPY", percent: null },
      { ticker: "NVDA", percent: -0.4 },
      { ticker: "MSFT", percent: null },
      { ticker: "AMD", percent: null },
    ],
  });
});
it("still researches the holding without inferring a direction from stale prices", async () => {
  load.mockResolvedValueOnce(
    emptyBookImpact(null, {
      persistence: "supabase",
      openTickers: ["NVDA"],
      stale: true,
      contributors: [
        {
          ticker: "NVDA",
          dayPercent: 9,
          side: "long",
          dayPnl: 900,
          unexplained: true,
        },
      ],
    }),
  );
  const response = await post(input);
  expect((await response.json()).note).toContain("quotes are stale");
  expect(run).toHaveBeenCalledWith("firm-store", {
    action: "research",
    articles: [],
    moves: [{ ticker: "NVDA", percent: null }],
  });
});

it("won't send fixture or locked book data to the provider", async () => {
  load
    .mockResolvedValueOnce(emptyBookImpact(null, { ownerLocked: true }))
    .mockResolvedValueOnce(emptyBookImpact(null, { usingFixtures: true }));
  expect((await post(input)).status).toBe(409);
  expect((await post(input)).status).toBe(409);
  expect(run).not.toHaveBeenCalled();
});
