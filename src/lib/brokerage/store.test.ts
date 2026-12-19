import { describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/session";
import { testSupabase } from "@/lib/supabase/test-client";
import { resolveFirmBrokerageOwner } from "./jobs";
import {
  bookIsBrokerageLinked,
  deleteHoldingsSourcedClosedLots,
  listConnectedBrokerageUserIds,
  listImportedHistoryLots,
  saveImportedClosedLots,
  listManualOpenKeys,
  listOpenSyncedPositions,
  listRemovedBrokerageAccountIds,
  listStoredAccounts,
  loadPositionSource,
  removeStoredBrokerageAccount,
  type StoredBrokerageAccount,
  type StoredBrokerageConnection,
} from "./store";
import type { ImportedClosedLot } from "./history";

vi.mock("@/lib/supabase/admin", () => ({
  canCreateAdminClient: () => true,
  createAdminClient: () => client,
}));
vi.mock("./sync", () => ({}));

let client: ReturnType<typeof testSupabase>;
const user: SessionUser = {
  id: "viewer",
  firmId: "firm",
  role: "member",
  isDemo: false,
  email: "",
  displayName: null,
};

describe("brokerage reads", () => {
  it("archives only the owner's selected account and excludes it from imports", async () => {
    let removedId: string | null = null;
    client = testSupabase((table, params, init) => {
      expect(params.get("firm_id")).toBe("eq.firm");
      if (table === "brokerage_accounts") {
        expect(params.get("user_id")).toBe("eq.viewer");
        if (params.has("book_id")) {
          expect(params.get("book_id")).toBe("eq.individual");
          return Response.json([{ snaptrade_account_id: "snap-individual" }]);
        }
        return Response.json([
          {
            id: "individual",
            book_id: "individual",
            position_books: { removed_brokerage_account_id: removedId },
          },
          {
            id: "ira",
            book_id: "ira",
            position_books: { removed_brokerage_account_id: null },
          },
        ]);
      }
      expect(table).toBe("position_books");
      expect(params.get("owner_id")).toBe("eq.viewer");
      if (init?.method === "PATCH") {
        expect(params.get("id")).toBe("eq.individual");
        removedId = JSON.parse(String(init.body)).removed_brokerage_account_id;
        return Response.json({ id: "individual" });
      }
      expect(params.get("removed_brokerage_account_id")).toBe("not.is.null");
      return Response.json(removedId ? [{ removed_brokerage_account_id: removedId }] : []);
    });

    await removeStoredBrokerageAccount(user, "individual");
    await removeStoredBrokerageAccount(user, "individual");
    expect(await listRemovedBrokerageAccountIds(user)).toEqual(new Set(["snap-individual"]));
    expect((await listStoredAccounts(user)).map((account) => account.id)).toEqual(["ira"]);
  });

  it("rejects removal when there is no matching account owned by the viewer", async () => {
    client = testSupabase((table, params, init) => {
      expect(table).toBe("brokerage_accounts");
      expect(init?.method).toBe("GET");
      expect(params.get("user_id")).toBe("eq.viewer");
      return Response.json([]);
    });
    await expect(removeStoredBrokerageAccount(user, "other-book")).rejects.toMatchObject({
      status: 404,
    });
  });

  it("looks up a teammate and their profile in one active membership query", async () => {
    const requests: [string, URLSearchParams][] = [];
    client = testSupabase((table, params) => {
      requests.push([table, params]);
      return Response.json([{
        firm_id: params.get("user_id") === "eq.owner" ? "firm" : "other",
        role: "member",
        profiles: { display_name: "Owner" },
      }]);
    });
    await expect(resolveFirmBrokerageOwner(user, "owner")).resolves.toMatchObject({
      id: "owner", firmId: "firm", displayName: "Owner",
    });
    expect(requests).toHaveLength(1);
    expect(requests[0][0]).toBe("team_memberships");
    expect(requests[0][1].get("is_active")).toBe("eq.true");
    expect(requests[0][1].get("select")).toContain("profiles(email,display_name)");
    await expect(resolveFirmBrokerageOwner(user, "outside")).rejects.toMatchObject({
      status: 403,
    });
  });

  it("includes second-page manual keys, holdings and connected owners", async () => {
    const requests: URLSearchParams[] = [];
    client = testSupabase((_, params) => {
      requests.push(params);
      const n = Number(params.get("offset"));
      return Response.json(Array.from({ length: n ? 1 : 1000 }, (_, i) => ({
        id: `lot-${n + i}`,
        quantity: 1,
        external_id: `holding-${n + i}`,
        ticker: `sym${n + i}`,
        side: "long",
        user_id: n ? "second" : "first",
      })));
    });
    expect(await listManualOpenKeys(user, "book")).toContain("SYM1000:long");
    const synced = await listOpenSyncedPositions(user, "account");
    expect(synced.at(-1)).toMatchObject({
      id: "lot-1000", externalId: "holding-1000", brokerageAccountId: "account",
    });
    expect(await listConnectedBrokerageUserIds()).toEqual(["first", "second"]);
    expect(requests.map((q) => q.get("offset"))).toEqual(["0", "1000", "0", "1000", "0", "1000"]);
    for (const q of requests) {
      expect(q.get("order")).toBe("id.asc");
      if (q.get("status") === "eq.connected") continue;
      expect(q.get("firm_id")).toBe("eq.firm");
      expect(q.get("status")).toBe("eq.open");
      if (q.get("source") === "eq.manual") expect(q.get("book_id")).toBe("eq.book");
      else expect(q.get("brokerage_account_id")).toBe("eq.account");
    }
  });

  it("does not reconcile partial or failed reads as empty results", async () => {
    client = testSupabase((_, params) =>
      params.get("offset") === "0"
        ? Response.json(Array(1000).fill({ id: "lot", ticker: "ABC", side: "long" }))
        : Response.json({ message: "read failed" }, { status: 400 }),
    );
    for (const read of [
      listManualOpenKeys,
      listOpenSyncedPositions,
      listImportedHistoryLots,
      deleteHoldingsSourcedClosedLots,
      bookIsBrokerageLinked,
      loadPositionSource,
    ]) {
      await expect(read(user, "id")).rejects.toMatchObject({ status: 503 });
    }
  });

  it("excludes FIFO history from placeholder lookup and deletion, keeping legacy null IDs", async () => {
    const requests: URLSearchParams[] = [];
    client = testSupabase((_, params) => {
      requests.push(params);
      if (params.has("id")) return new Response(null, { status: 204 });
      return Response.json([
        { id: "legacy", ticker: "ABC", external_id: null },
        { id: "fifo", ticker: "ABC", external_id: "hist:one" },
        { id: "active", ticker: "XYZ", external_id: "holding" },
      ]);
    });
    expect(await deleteHoldingsSourcedClosedLots(user, "account", {
      excludeTickers: ["xyz"],
    })).toBe(1);
    expect(requests).toHaveLength(2);
    for (const q of requests) {
      expect(q.get("firm_id")).toBe("eq.firm");
      expect(q.get("brokerage_account_id")).toBe("eq.account");
      expect(q.get("source")).toBe("eq.snaptrade");
      expect(q.get("status")).toBe("eq.closed");
      expect(q.get("or")).toBe('(external_id.is.null,external_id.not.like."hist:%")');
    }
    expect(requests[1].get("id")).toBe("in.(legacy)");
  });
});

describe("saving brokerage history", () => {
  const account: StoredBrokerageAccount = {
    id: "account", connectionId: "connection", userId: user.id,
    snaptradeAccountId: "broker-account", name: "Day Trading", numberMasked: null,
    accountType: null, bookId: "book", lastSyncAt: null,
  };
  const connection: StoredBrokerageConnection = {
    id: "connection", userId: user.id, firmId: "firm",
    snaptradeAuthorizationId: "broker-connection", brokerageSlug: "SCHWAB",
    brokerageName: "Schwab", status: "connected", lastSyncAt: null, lastSyncError: null,
  };
  function closedLot(index: number): ImportedClosedLot {
    return {
      externalId: `hist:${index}`, ticker: "AAPL", assetType: "equity", side: "long",
      quantity: 1, multiplier: 1, entryPrice: 100, entryDate: "2025-10-01",
      closePrice: 105, closeDate: "2026-02-01", closedAt: "2026-02-01T16:00:00Z",
      currency: "USD", fees: 1,
    };
  }

  it("saves large imports in batches and only updates records that changed on retry", async () => {
    const saved = new Map<string, Record<string, unknown>>();
    const batchSizes: number[] = [];
    const changes: unknown[] = [];
    client = testSupabase((table, query, init) => {
      expect(table).toBe("positions");
      if (init?.method === "POST") {
        const rows = JSON.parse(String(init.body));
        batchSizes.push(rows.length);
        for (const row of rows) {
          saved.set(row.external_id, { ...row, id: row.external_id, fees: row.fees.toFixed(8) });
        }
        return new Response(null, { status: 201 });
      }
      if (init?.method === "PATCH") {
        expect(query.get("firm_id")).toBe("eq.firm");
        expect(query.get("brokerage_account_id")).toBe("eq.account");
        const patch = JSON.parse(String(init.body));
        const id = query.get("id")!.slice(3);
        saved.set(id, { ...saved.get(id), ...patch });
        changes.push(patch);
        return new Response(null, { status: 204, headers: { "Content-Range": "*/1" } });
      }
      const offset = Number(query.get("offset")) || 0;
      return Response.json([...saved.values()].slice(offset, offset + 1000));
    });
    const lots = Array.from({ length: 1925 }, (_, index) => closedLot(index));
    lots[1] = { ...lots[1]!, fees: 1 / 3 };
    expect(await saveImportedClosedLots(user, account, connection, lots))
      .toEqual({ imported: 1925, updated: 0, skipped: 0 });
    expect(batchSizes).toHaveLength(20);
    expect(batchSizes.at(-1)).toBe(25);
    expect(saved.get("hist:0")).toMatchObject({
      firm_id: user.firmId, created_by: user.id, book_id: "book", status: "closed", source: "snaptrade",
    });
    lots[0] = { ...lots[0]!, fees: 2 };
    expect(await saveImportedClosedLots(user, account, connection, lots))
      .toEqual({ imported: 0, updated: 1, skipped: 0 });
    expect(batchSizes).toHaveLength(20);
    expect(changes).toEqual([{ quantity: 1, entry_price: 100, close_price: 105, fees: 2 }]);
    expect(saved.size).toBe(1925);
  });

  it("keeps the rest of a batch when another import already saved a lot", async () => {
    const conflict = () => Response.json({ code: "23505", message: "duplicate" }, { status: 409 });
    client = testSupabase((_, __, init) => {
      if (init?.method !== "POST") return Response.json([]);
      const value = JSON.parse(String(init.body));
      return Array.isArray(value) || value.external_id === "hist:1"
        ? conflict()
        : new Response(null, { status: 201 });
    });
    expect(await saveImportedClosedLots(user, account, connection, [closedLot(1), closedLot(2)]))
      .toEqual({ imported: 1, updated: 0, skipped: 1 });
  });
});
