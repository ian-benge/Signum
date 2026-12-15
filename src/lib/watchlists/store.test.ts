import { describe, expect, it, vi } from "vitest";
import { testSupabase } from "@/lib/supabase/test-client";
import { listFirmSharedCoverage } from "./store";

vi.mock("@/lib/api/http", () => ({ fixturesEnabled: () => false }));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ FIRM_ID: "desk" }) }));
vi.mock("@/lib/supabase/admin", () => ({
  canCreateAdminClient: () => true,
  createAdminClient: () => client,
}));

let client: ReturnType<typeof testSupabase>;

describe("shared coverage", () => {
  it("pairs the two independent reads at each stage and preserves membership order across ties", async () => {
    const requests: [string, URLSearchParams][] = [];
    const parents = Promise.withResolvers<void>();
    const members = Promise.withResolvers<void>();
    client = testSupabase(async (table, params) => {
      requests.push([table, params]);
      if (table === "watchlists") {
        await parents.promise;
        return Response.json([{ id: "list", visibility: "shared" }]);
      }
      if (table === "sectors") {
        parents.resolve();
        return Response.json([{ id: "sector" }]);
      }
      if (table === "sector_instruments") {
        members.resolve();
        return Response.json([{ sector_id: "sector", instruments: { symbol: "abc" } }]);
      }
      await members.promise;
      const offset = Number(params.get("offset"));
      return Response.json(
        Array.from({ length: offset ? 1 : 1000 }, (_, index) => ({
          watchlist_id: "list",
          sort_order: 0,
          instruments: { symbol: `s${offset + index}` },
        })),
      );
    });

    const result = await listFirmSharedCoverage();
    expect(result.persistence).toBe("supabase");
    expect(result.lists[0].symbols).toHaveLength(1001);
    expect(result.lists[0].symbols.at(-1)).toBe("S1000");
    expect(result.sectors[0].symbols).toEqual(["ABC"]);
    expect(requests).toHaveLength(5);
    for (const [table, params] of requests) {
      if (table === "watchlists" || table === "sectors") {
        expect(params.get("firm_id")).toBe("eq.desk");
        expect(params.get("archived_at")).toBe("is.null");
        if (table === "watchlists") expect(params.get("visibility")).toBe("eq.shared");
      } else {
        expect(params.get("order")).toBe("sort_order.asc,id.asc");
        expect(params.get("limit")).toBe("1000");
      }
    }
  });
});
