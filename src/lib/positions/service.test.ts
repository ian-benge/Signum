import { describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/session";
import { testSupabase } from "@/lib/supabase/test-client";
import { buildPositionsSnapshot } from "./service";
import { loadOpenPositionTickers } from "./store";

vi.mock("@/lib/api/http", () => ({ fixturesEnabled: () => false }));
vi.mock("@/lib/supabase/server", () => ({
  canCreateServerClient: () => true,
  createClient: async () => client,
}));
vi.mock("@/lib/supabase/admin", () => ({
  canCreateAdminClient: () => true,
  createAdminClient: () => client,
}));
vi.mock("@/lib/brokerage/client", () => ({ isSnapTradeConfigured: () => true }));
vi.mock("./alerts", () => ({}));
vi.mock("./market", () => ({
  loadPositionMarketContext: async () => ({
    quotes: new Map([["ABC", { last: 12, priorClose: 11 }]]),
    closes: new Map(),
    asOf: "2026-08-01T15:00:00Z",
    stale: false,
    latencyCoverageLabel: "test",
  }),
}));

let client: ReturnType<typeof testSupabase>;
const user: SessionUser = {
  id: "viewer",
  role: "member",
  firmId: "desk",
  isDemo: false,
  email: "",
  displayName: null,
};

const lot = {
  firm_id: "desk",
  created_by: "owner",
  book_id: "main",
  ticker: "ABC",
  status: "open",
  side: "long",
  quantity: 2,
  multiplier: 1,
  entry_date: "2025-01-01",
  entry_price: 10,
};

describe("position reads", () => {
  it("uses one firm read for teammate lots, counts, and related historical closes", async () => {
    const requests: [string, URLSearchParams][] = [];
    const teamStarted = Promise.withResolvers<void>();
    client = testSupabase(async (table, params) => {
      requests.push([table, params]);
      if (table === "team_memberships") {
        teamStarted.resolve();
        return Response.json([{ user_id: user.id }, { user_id: "owner" }]);
      }
      if (table === "positions") {
        await teamStarted.promise;
        return Response.json([
          { ...lot, id: "open" },
          { ...lot, id: "past", status: "closed", close_date: "2025-02-01", close_price: 15 },
          { ...lot, id: "mine", book_id: "viewer-main", created_by: user.id },
          { ...lot, id: "other", book_id: "other" },
          { ...lot, id: "former", created_by: "former", book_id: "former-book" },
          { ...lot, id: "no-owner", created_by: null, book_id: null },
        ]);
      }
      if (table === "position_books") {
        return Response.json([
          { id: "main", owner_id: "owner", title: "Main", account_value: null, fees: 10 },
          { id: "other", owner_id: "owner", title: "Other", account_value: 5 },
        ]);
      }
      if (table === "profiles") return Response.json({ position_trade_emails: true });
      return Response.json([]);
    });
    const snapshot = await buildPositionsSnapshot({
      user,
      ownerId: "owner",
      includeClosed: false,
    });
    expect(snapshot).toMatchObject({
      ownerId: "owner",
      bookId: "main",
      canEdit: false,
      tradeEmails: true,
      accountValue: null,
      summary: { cash: null, fees: null, realizedPnl: 10, unrealizedPnl: 4 },
    });
    expect(snapshot.positions.map((row) => row.id)).toEqual(["open", "past"]);
    expect(snapshot.books).toMatchObject([
      { id: "main", openCount: 1, positionCount: 2, fees: 0 },
      { id: "other", openCount: 1, positionCount: 1 },
    ]);
    expect(Object.fromEntries(snapshot.owners.map((o) => [o.id, o.openCount]))).toEqual({
      viewer: 1, owner: 2, former: 1, unassigned: 1,
    });
    expect(requests.map(([table]) => table).sort()).toEqual([
      "brokerage_accounts", "brokerage_connections", "position_books",
      "positions", "profiles", "team_memberships",
    ]);
    for (const [table, params] of requests) {
      if (table !== "profiles") expect(params.get("firm_id")).toBe("eq.desk");
      if (table === "position_books") expect(params.get("owner_id")).toBe("eq.owner");
      if (table.startsWith("brokerage_")) expect(params.get("user_id")).toBe("eq.owner");
    }
  });

  it("loads all open ticker pages for the firm before deduplicating", async () => {
    const requests: URLSearchParams[] = [];
    client = testSupabase((_, params) => {
      requests.push(params);
      return Response.json(
        params.get("offset") === "0"
          ? Array(1000).fill({ ticker: "abc" })
          : [{ ticker: "XYZ" }],
      );
    });
    expect(await loadOpenPositionTickers("desk")).toEqual(["ABC", "XYZ"]);
    expect(requests.map((p) => p.get("offset"))).toEqual(["0", "1000"]);
    for (const params of requests) {
      expect(params.get("select")).toBe("ticker");
      expect(params.get("order")).toBe("id.asc");
      expect(params.get("status")).toBe("eq.open");
      expect(params.get("firm_id")).toBe("eq.desk");
    }
  });
});
