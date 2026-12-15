import { describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/session";
import { testSupabase } from "@/lib/supabase/test-client";
import { resolveFirmBrokerageOwner } from "./jobs";
import {
  bookIsBrokerageLinked,
  deleteHoldingsSourcedClosedLots,
  listConnectedBrokerageUserIds,
  listImportedHistoryIds,
  listManualOpenKeys,
  listOpenSyncedPositions,
  loadPositionSource,
} from "./store";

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
      listImportedHistoryIds,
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
