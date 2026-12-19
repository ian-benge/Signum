import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fixtureSectorRecords } from "@/lib/fixtures/watchlists";
import { POST } from "./route";

const { session, list, append, create, search, themeSearch } = vi.hoisted(
  () => ({
    session: vi.fn(),
    list: vi.fn(),
    append: vi.fn(),
    create: vi.fn(),
    search: vi.fn(),
    themeSearch: vi.fn(),
  }),
);
vi.mock("@/lib/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/session")>()),
  getSessionUser: session,
}));
vi.mock("@/lib/watchlists/store", () => ({
  listStoredSectors: list,
  appendDiscoveredCompanies: append,
  createStoredSector: create,
}));
vi.mock("@/lib/dashboard/sector-discovery", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/dashboard/sector-discovery")
  >()),
  scanCompanies: search,
  scanThemes: themeSearch,
}));

const origin = "http://localhost:3001";
const user = { id: "admin", firmId: "firm", role: "admin", isDemo: false };
const group = fixtureSectorRecords()[0];
function post(input: object, from = origin) {
  return POST(
    new Request(origin + "/api/dashboard/sectors/discover", {
      method: "POST",
      headers: { origin: from, "content-type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
}
beforeEach(() => {
  vi.stubEnv("OPENAI_HEATMAP_API_KEY", "test-only");
  session.mockResolvedValue(user);
  list.mockResolvedValue({ persistence: "supabase", sectors: [group] });
  search.mockResolvedValue({ proposals: [], skipped: 0 });
  themeSearch.mockResolvedValue({ themes: [], skipped: 0 });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it("uses the signed-in workspace's active groups and only invokes the model on a valid scan", async () => {
  const response = await post({ action: "plan" });
  expect(await response.json()).toEqual({
    batchSize: 4,
    groups: [{ id: group.id, name: group.name }],
  });
  expect(list).toHaveBeenCalledWith(user);
  expect((await post({ action: "scan", ids: ["outside"] })).status).toBe(409);
  expect(search).not.toHaveBeenCalled();
  expect((await post({ action: "scan", ids: [group.id] })).status).toBe(200);
  expect(search).toHaveBeenCalledWith(user, [group], expect.anything());
  expect((await post({ action: "themes", topic: "" })).status).toBe(200);
  expect(themeSearch).toHaveBeenCalledWith(
    user,
    [group],
    "",
    expect.anything(),
  );
  expect(append).not.toHaveBeenCalled();
});

it("blocks cross-site requests, unsigned additions and demo sessions before charging or writing", async () => {
  expect((await post({ action: "plan" }, "https://example.com")).status).toBe(
    403,
  );
  expect(
    (
      await post({
        action: "apply",
        proposals: [{ sectorId: group.id, ticker: "XYZ" }],
      })
    ).status,
  ).toBe(400);
  session.mockResolvedValueOnce({ ...user, isDemo: true });
  expect((await post({ action: "scan", ids: [group.id] })).status).toBe(403);
  expect(list).not.toHaveBeenCalled();
  expect(search).not.toHaveBeenCalled();
  expect(append).not.toHaveBeenCalled();
});

it.each([
  { action: "plan" },
  { action: "scan", ids: [group.id] },
  { action: "themes", topic: "" },
  { action: "apply", proposals: [] },
  { action: "createTheme", theme: {} },
])("denies non-admins before processing $action", async (input) => {
  vi.stubEnv("OPENAI_HEATMAP_API_KEY", "");
  session.mockResolvedValue({ ...user, id: "member", role: "member" });
  expect((await post(input)).status).toBe(403);
  expect(list).not.toHaveBeenCalled();
  expect(search).not.toHaveBeenCalled();
  expect(themeSearch).not.toHaveBeenCalled();
  expect(append).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
});

it("requires a signed-in user", async () => {
  session.mockResolvedValue(null);
  expect((await post({ action: "plan" })).status).toBe(401);
  expect(list).not.toHaveBeenCalled();
});
