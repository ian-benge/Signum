import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as history } from "./history/route";
import { POST as sync } from "./sync/route";

const state = vi.hoisted(() => ({
  snapshot: vi.fn(),
  brokerage: vi.fn(),
  viewer: { id: "viewer", firmId: "firm" },
  owner: { id: "owner", firmId: "firm" },
}));
vi.mock("@/lib/auth/authorize", () => ({ requirePermission: async () => state.viewer }));
vi.mock("@/lib/positions/store", () => ({ resolvePersistenceMode: () => "supabase" }));
vi.mock("@/lib/positions/service", () => ({ buildPositionsSnapshot: state.snapshot }));
vi.mock("@/lib/brokerage/jobs", () => ({ resolveFirmBrokerageOwner: async () => state.owner }));
vi.mock("@/lib/brokerage/sync", () => ({
  importBrokerageHistory: async () => ({ imported: 1 }),
  syncBrokerageHoldings: async () => ({ imported: 1 }),
  loadBrokerageSnapshot: state.brokerage,
}));

describe.each([["sync", sync], ["history", history]] as const)("brokerage %s", (name, post) => {
  const request = () => new Request(`http://localhost/api/brokerage/${name}?owner=owner`, {
    method: "POST",
    body: "{}",
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reuses the requested owner's brokerage view", async () => {
    const brokerage = { connections: [{ id: "connection" }] };
    state.snapshot.mockResolvedValue({ ownerId: "owner", brokerage });
    const response = await post(request());
    expect(await response.json()).toMatchObject({ imported: 1, brokerage });
    expect(state.snapshot).toHaveBeenCalledWith(expect.objectContaining({
      user: state.viewer, ownerId: state.owner.id,
    }));
    expect(state.brokerage).not.toHaveBeenCalled();
  });

  it("does not substitute a fallback viewer's brokerage data for the requested owner", async () => {
    state.snapshot.mockResolvedValue({ ownerId: "viewer", brokerage: { connections: [] } });
    state.brokerage.mockResolvedValue({ connections: [{ id: "owner-connection" }] });
    const response = await post(request());
    expect(state.brokerage).toHaveBeenCalledWith(state.viewer, state.owner.id);
    expect((await response.json()).brokerage.connections[0].id).toBe("owner-connection");
  });
});
