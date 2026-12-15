import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { SupabaseReportJobStore } from "./supabase-job-store";

function run(status: string, startedAt: string | null = null) {
  return {
    id: "run",
    firm_id: "firm",
    edition: "midday",
    trading_date: "2026-08-10",
    status: "queued",
    updated_at: startedAt ?? new Date().toISOString(),
    stage_metadata: { artifacts: {} },
    report_run_stages: [{ stage: "queued", status, started_at: startedAt }],
  };
}

// Exercise the actual SDK's query filters and cardinality without any network.
function mockStore(...responses: unknown[]) {
  const requests: Array<{ url: URL; method: string; body?: string }> = [];
  const client = createClient("https://unit.invalid", "fixture", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      fetch: async (input, init) => {
        requests.push({
          url: new URL(String(input)),
          method: init?.method ?? "GET",
          body: init?.body?.toString(),
        });
        const response = responses.shift();
        if (response instanceof Response) return response;
        if (!response) throw new Error("Unexpected database request");
        return Response.json(response);
      },
    },
  });
  return { store: new SupabaseReportJobStore(client), requests };
}

describe("Supabase report stage claims", () => {
  it("loads active runs and stage state in a single read", async () => {
    const { store, requests } = mockStore([run("pending"), run("completed")]);
    const runs = await store.listActiveRuns();
    expect(runs.map((row) => row.stages[0]?.status)).toEqual([
      "pending",
      "completed",
    ]);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url.searchParams.get("select")).toContain(
      "report_run_stages(",
    );
  });

  it("cannot reclaim a running stage during its lease", async () => {
    const { store, requests } = mockStore(
      run("running", new Date().toISOString()),
    );
    expect((await store.claimStage("run", "queued")).claimed).toBe(false);
    expect(requests).toHaveLength(1);
  });

  it("stops on a lost race and fences expired leases by their start time", async () => {
    const oldStart = "2020-01-01T00:00:00.000Z";
    const { store, requests } = mockStore(
      run("running", oldStart),
      [],
      run("running", new Date().toISOString()),
    );
    expect((await store.claimStage("run", "queued")).claimed).toBe(false);
    const writes = requests.filter((row) => row.method === "PATCH");
    expect(writes).toHaveLength(1);
    expect(writes[0]?.url.searchParams.get("status")).toBe("eq.running");
    expect(writes[0]?.url.searchParams.get("started_at")).toBe(
      `eq.${oldStart}`,
    );
  });

  it("persists artifacts before marking stages complete and binds writes to the claim", async () => {
    const now = new Date().toISOString();
    const { store, requests } = mockStore(
      run("pending"),
      [{ id: "stage" }],
      run("running", now),
      { id: "run" },
      { id: "stage" },
      run("completed", now),
    );
    const claim = await store.claimStage("run", "queued");
    expect(claim.claimed).toBe(true);
    await store.completeStage(
      "run",
      "queued",
      { accepted: true },
      {},
      claim.run,
    );
    expect(requests).toHaveLength(6);
    expect(requests[1]?.url.searchParams.get("status")).toBe("eq.pending");
    expect(requests[3]?.body).toContain('"accepted":true');
    expect(requests[3]?.url.searchParams.get("updated_at")).toBe(`eq.${now}`);
    expect(requests[4]?.body).toContain('"status":"completed"');
    expect(requests[4]?.url.searchParams.get("started_at")).toBe(`eq.${now}`);
  });

  it("does not mark a stage complete if the artifact write fails", async () => {
    const { store, requests } = mockStore(
      run("running", new Date().toISOString()),
      Response.json({ message: "storage failed" }, { status: 400 }),
    );
    await expect(store.completeStage("run", "queued", {})).rejects.toThrow(
      "storage failed",
    );
    expect(requests).toHaveLength(2);
  });
});
