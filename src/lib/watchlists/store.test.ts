import { describe, expect, it, vi } from "vitest";
import { testSupabase } from "@/lib/supabase/test-client";
import { appendDiscoveredCompanies, createStoredSector, listFirmSharedCoverage } from "./store";
import { fixtureSectorRecords } from "@/lib/fixtures/watchlists";

vi.mock("@/lib/api/http", () => ({ fixturesEnabled: () => false }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client, canCreateServerClient: () => true }));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ FIRM_ID: "desk" }) }));
vi.mock("@/lib/supabase/admin", () => ({
  canCreateAdminClient: () => true,
  createAdminClient: () => client,
}));

let client: ReturnType<typeof testSupabase>;

describe("shared coverage", () => {
  it.each([true, false])("publishes the theme only after the membership write succeeds (%s)", async success => {
    const user = {id:"reviewer",email:"member@example.com",displayName:null,role:"member" as const,firmId:"desk",isDemo:false};
    const symbols = ["MU", "QCOM"];
    const evidence = symbols.map(ticker=>({ticker,name:ticker,reason:"Supplier",source:"https://example.org/ir"}));
    const mutations:string[] = [];
    let published = false;
    const row = {id:"basket",firm_id:"desk",kind:"theme",slug:"frontier",name:"Frontier"};
    client = testSupabase((table,params,init)=>{
      if (init?.method === "GET") {
        if (table === "instruments") return Response.json(symbols.map(symbol=>({id:symbol,name:symbol,symbol})));
        if (table === "sectors") return Response.json(published?[row]:[]);
        return Response.json(symbols.map(symbol=>({sector_id:"basket",instruments:{symbol}})));
      }
      mutations.push(init?.method+" "+table);
      if (init?.method === "DELETE") {
        expect(params.get("archived_at")).toBe("not.is.null");
        return new Response(null,{status:204});
      }
      const body=JSON.parse(String(init?.body));
      if (table === "sector_instruments") {
        expect(body).toHaveLength(2);
        return success ? Response.json(body) : Response.json({message:"failed"},{status:400});
      }
      if (init?.method === "POST") {
        expect(body.archived_at).toBeTruthy();
        return Response.json({...row,archived_at:body.archived_at});
      }
      expect(body.archived_at).toBeNull();
      published=true;
      return Response.json({id:"basket"});
    });
    const save=createStoredSector(user,{name:row.name,kind:"theme",symbols},evidence);
    if (success) await expect(save).resolves.toMatchObject({symbols,kind:"theme"});
    else await expect(save).rejects.toThrow(/Unable to save/);
    expect(mutations).toEqual(["POST sectors","POST sector_instruments", success?"PATCH sectors":"DELETE sectors"]);
    expect(published).toBe(success);
  });

  it("appends approved memberships once, preserving existing rows, order and evidence", async () => {
    const group = fixtureSectorRecords()[0];
    const proposal = { sectorId: group.id, ticker: "NEW", reason: "New product", source: "https://example.com/" };
    const requests: string[] = [];
    client = testSupabase((table, params, init) => {
      requests.push(table);
      if (table === "instruments") {
        expect(params.get("symbol")).toBe("in.(NEW)");
        return Response.json([{ id: "instrument", symbol: "NEW", name: "Company" }]);
      }
      expect(init?.method).toBe("POST");
      expect(new Headers(init?.headers).get("prefer")).toContain("ignore-duplicates");
      expect(params.get("on_conflict")).toBe("sector_id,instrument_id");
      const rows = JSON.parse(String(init?.body));
      expect(rows).toEqual([{
        sector_id: group.id, instrument_id: "instrument",
        sort_order: Math.max(...group.items.map(item => item.sortOrder)) + 10,
        rationale: proposal.reason, source_url: proposal.source,
      }]);
      return Response.json(rows);
    });
    expect(await appendDiscoveredCompanies([group], [
      proposal, proposal, { ...proposal, ticker: group.symbols[0] },
    ])).toBe(1);
    expect(requests).toEqual(["instruments", "sector_instruments"]);
    await expect(appendDiscoveredCompanies([], [proposal])).rejects.toThrow(/changed/);
  });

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
