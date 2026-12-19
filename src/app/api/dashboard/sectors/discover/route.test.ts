import { readFileSync } from "node:fs";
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
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it("plans every seeded company group and keeps the official ETF tape and private notes local", async () => {
  const sql = readFileSync(
    "supabase/migrations/20260815020000_coverage_new_collections.sql",
    "utf8",
  );
  const records = [
    ...sql.matchAll(/firm, '([^']+)', '([^']+)', '(industry|theme|sector)'/g),
  ].map(([, slug, name, kind]) => ({ ...group, slug, id: slug, name, kind }));
  expect(records).toHaveLength(32);
  const actual = await vi.importActual<
    typeof import("@/lib/dashboard/sector-discovery")
  >("@/lib/dashboard/sector-discovery");
  search.mockImplementation(actual.scanCompanies);
  const outbound: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const input = JSON.parse(JSON.parse(String(init.body)).input);
      const groups = input.groups.map(
        ({ id, name }: { id: string; name: string }) => {
          outbound.push(name);
          return { id, additions: [] };
        },
      );
      return Response.json({
        status: "completed",
        output: [
          { type: "web_search_call", status: "completed" },
          {
            type: "message",
            content: [
              { type: "output_text", text: JSON.stringify({ groups }) },
            ],
          },
        ],
      });
    }),
  );
  const expected = records.filter(
    ({ slug }) => slug !== "official-sector-tape",
  );
  list.mockResolvedValue({
    persistence: "supabase",
    sectors: [
      ...records,
      { ...group, id: "private", name: "Private client holdings" },
    ],
  });
  const plan = await (await post({ action: "plan" })).json();
  expect(plan.groups).toEqual(expected.map(({ id, name }) => ({ id, name })));
  for (let offset = 0; offset < expected.length; offset += plan.batchSize) {
    const ids = expected
      .slice(offset, offset + plan.batchSize)
      .map(({ id }) => id);
    expect((await post({ action: "scan", ids })).status).toBe(200);
  }
  expect(search.mock.calls.flatMap((call) => call[1])).toEqual(expected);
  expect(outbound).toEqual(expected.map(({ name }) => name));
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
