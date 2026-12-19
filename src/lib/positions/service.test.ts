import { describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/session";
import { testSupabase } from "@/lib/supabase/test-client";
import { buildPositionsSnapshot } from "./service";
import {
  closeStoredPosition,
  insertStoredPosition,
  listClosedTradeHistory,
  loadOwnBookLedger,
  loadOpenPositionTickers,
  moveManualPositionToBook,
  updateStoredPosition,
} from "./store";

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
  it("reads all saved close dates for the owner's ledger, but not a teammate's ledger", async () => {
    let ownerId = "owner";
    const ledgerReads: URLSearchParams[] = [];
    client = testSupabase((table, params) => {
      if (table === "position_books") {
        return Response.json({ id: "main", owner_id: ownerId, title: "Schwab", fees: 3 });
      }
      expect(table).toBe("positions");
      ledgerReads.push(params);
      return Response.json([
        { ...lot, close_date: "2024-01-04", close_price: 15, fees: 1 },
        { ...lot, close_date: "2025-12-11", close_price: 12, fees: 2 },
      ]);
    });
    await expect(loadOwnBookLedger(user, "main")).rejects.toMatchObject({ status: 403 });
    expect(ledgerReads).toHaveLength(0);
    ownerId = user.id;
    const ledger = await loadOwnBookLedger(user, "main");
    expect(ledgerReads[0]?.get("created_by")).toBe("eq.viewer");
    expect(ledgerReads[0]?.get("close_date")).toBeNull();
    expect(ledger.accountFees).toBe(3);
    expect(ledger.days).toMatchObject([
      { date: "2024-01-04", gross: 10, fees: 1 },
      { date: "2025-12-11", gross: 4, fees: 2 },
    ]);
  });

  it("reads older saved closes for the selected book without the desk's last-month window", async () => {
    client = testSupabase((table, params) => {
      if (table === "position_books") {
        return Response.json({ id: "main", owner_id: "owner", title: "Schwab", source: "snaptrade" });
      }
      expect(table).toBe("positions");
      expect(params.get("firm_id")).toBe("eq.desk");
      expect(params.get("book_id")).toBe("eq.main");
      expect(params.get("created_by")).toBe("eq.owner");
      expect(params.get("status")).toBe("eq.closed");
      expect(params.getAll("close_date")).toEqual(["gte.2026-01-01", "lte.2026-01-31"]);
      expect(params.get("offset")).toBe("25");
      expect(params.get("limit")).toBe("25");
      return Response.json([{
        ...lot, id: "january", status: "closed", source: "snaptrade",
        entry_date: "2026-01-05", close_date: "2026-01-12", close_price: 15, fees: 2,
      }], { headers: { "Content-Range": "25-25/26" } });
    });
    await expect(listClosedTradeHistory(user, {
      bookId: "main", page: 2, from: "2026-01-01", through: "2026-01-31",
    })).resolves.toEqual({
      total: 26,
      trades: [{
        id: "january", ticker: "ABC", side: "long", quantity: 2, currency: "USD",
        entryDate: "2026-01-05", closeDate: "2026-01-12", realizedPnl: 8, imported: true,
      }],
    });
  });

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

  it("scopes dashboard symbols to the requested owner across their books", async () => {
    const requests: URLSearchParams[] = [];
    client = testSupabase((_, params) => {
      requests.push(params);
      return Response.json([{ ticker: "AMD" }]);
    });
    expect(await loadOpenPositionTickers("desk", "owner")).toEqual(["AMD"]);
    expect(requests[0].get("firm_id")).toBe("eq.desk");
    expect(requests[0].get("created_by")).toBe("eq.owner");
    expect(requests[0].has("book_id")).toBe(false);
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
      expect(params.get("select")).toBe("ticker,active_book:position_books()");
      expect(params.get("active_book.removed_brokerage_account_id")).toBe("is.null");
      expect(params.get("or")).toBe("(book_id.is.null,active_book.not.is.null)");
      expect(params.get("order")).toBe("id.asc");
      expect(params.get("status")).toBe("eq.open");
      expect(params.get("firm_id")).toBe("eq.desk");
    }
  });
});

describe("manual lot writes", () => {
  const ownedLot = {
    ...lot,
    id: "apple",
    ticker: "AAPL",
    created_by: user.id,
    book_id: "main",
    source: "manual",
    updated_at: "2026-08-01T14:00:00Z",
  };

  it("rejects new and existing manual lots in a linked book", async () => {
    const requests: string[] = [];
    client = testSupabase((table, params) => {
      requests.push(table);
      expect(params.get("updated_at")).toBeNull();
      return Response.json(table === "position_books"
        ? { id: "main", owner_id: user.id, title: "Broker", source: "snaptrade" }
        : ownedLot);
    });
    await expect(insertStoredPosition(user, {
      ticker: "AAPL", assetType: "equity", side: "long", quantity: 2,
      entryPrice: 10, entryDate: "2025-01-01", currency: "USD", multiplier: 1,
      strategy: null, notes: null,
    }, user.id, "main")).rejects.toThrow(/only accept positions synced/i);
    expect(requests).toEqual(["position_books"]);
    await expect(updateStoredPosition(user, "apple", { entryDate: "2025-01-02" }))
      .rejects.toThrow(/move this manually entered lot/i);
    await expect(closeStoredPosition(user, "apple", { closePrice: 11, closeDate: "2025-01-02" }))
      .rejects.toThrow(/move this manually entered lot/i);
  });

  it("edits and closes a user-owned manual lot through the session client", async () => {
    client = testSupabase((table, params) => {
      if (table === "position_books") {
        return Response.json({ id: "main", owner_id: user.id, title: "Main", source: "manual" });
      }
      expect(params.get("created_by")).toBe(`eq.${user.id}`);
      if (!params.has("updated_at")) return Response.json(ownedLot);
      expect(params.get("book_id")).toBe("eq.main");
      expect(params.get("source")).toBe("eq.manual");
      return Response.json(params.has("status")
        ? { ...ownedLot, status: "closed" }
        : { ...ownedLot, entry_date: "2025-01-02" });
    });
    await expect(updateStoredPosition(user, "apple", { entryDate: "2025-01-02" }))
      .resolves.toMatchObject({ entryDate: "2025-01-02" });
    await expect(closeStoredPosition(user, "apple", { closePrice: 11, closeDate: "2025-01-02" }))
      .resolves.toMatchObject({ remaining: null, closed: { status: "closed" } });
  });

  it("can move an old manual lot off a linked book without changing the lot", async () => {
    client = testSupabase((table, params) => {
      if (table === "position_books") {
        const target = params.get("id") === "eq.manual";
        return Response.json({
          id: target ? "manual" : "main", owner_id: user.id,
          title: target ? "Manual" : "Broker", source: target ? "manual" : "snaptrade",
        });
      }
      return Response.json(params.has("updated_at") ? { ...ownedLot, book_id: "manual" } : ownedLot);
    });
    await expect(moveManualPositionToBook(user, "apple", "manual"))
      .resolves.toMatchObject({ id: "apple", ticker: "AAPL", bookId: "manual", status: "open" });
  });
});
