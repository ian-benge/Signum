import { afterEach, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/session";
import { loadDashboardBookImpact } from "@/lib/dashboard/book-impact-load";
import { emptyPositionsSnapshot } from "@/lib/positions/assemble";
import type { PositionBook } from "@/lib/positions/types";
import { livePositionsSnapshot } from "./live-positions-snapshot";

const { readHosted, listRemovedBooks, buildLocal } = vi.hoisted(() => ({
  readHosted: vi.fn(),
  listRemovedBooks: vi.fn(),
  buildLocal: vi.fn(),
}));
vi.mock("./live-snapshot", () => ({ liveSnapshot: readHosted }));
vi.mock("./live-data", () => ({ localLiveEnabled: () => true }));
vi.mock("@/lib/brokerage/store", () => ({ listRemovedBrokerageBooks: listRemovedBooks }));
vi.mock("@/lib/positions/service", () => ({ buildPositionsSnapshot: buildLocal }));

const user: SessionUser = {
  id: "owner",
  firmId: "firm",
  email: "",
  displayName: null,
  role: "member",
  isDemo: false,
};
const individual: PositionBook = {
  id: "individual",
  ownerId: user.id,
  title: "Schwab Individual",
  source: "snaptrade",
  positionCount: 0,
  openCount: 0,
  accountValue: null,
};
const ira: PositionBook = { ...individual, id: "ira", title: "Schwab IRA" };

function hostedSnapshot(bookId: string) {
  return {
    ...emptyPositionsSnapshot(null),
    ownerId: user.id,
    viewerId: user.id,
    bookId,
    books: [individual, ira],
    feedCoverage: "iex",
    brokerage: {
      configured: true,
      connectable: true,
      connections: [{
        id: "schwab",
        brokerageName: "Charles Schwab",
        brokerageSlug: "SCHWAB",
        status: "connected" as const,
        lastSyncAt: null,
        lastSyncError: null,
        accounts: [individual, ira].map((book) => ({
          id: book.id,
          bookId: book.id,
          name: book.title,
          numberMasked: null,
          lastSyncAt: null,
        })),
      }],
    },
  };
}

afterEach(() => vi.resetAllMocks());

it("switches away from the archived account even when the hosted release returns it", async () => {
  listRemovedBooks.mockResolvedValue([{ id: individual.id, accountId: "snap-individual" }]);
  readHosted
    .mockResolvedValueOnce(hostedSnapshot(individual.id))
    .mockResolvedValueOnce(hostedSnapshot(ira.id));

  const snapshot = await livePositionsSnapshot(user, { includeClosed: "1" });

  expect(readHosted).toHaveBeenLastCalledWith("/api/positions", {
    owner: user.id,
    book: ira.id,
    includeClosed: "1",
  });
  expect(snapshot.bookId).toBe(ira.id);
  expect(snapshot.books).toEqual([ira]);
  expect(snapshot.feedCoverage).toBe("iex");
  expect(snapshot.brokerage?.connections[0]?.accounts.map((account) => account.bookId))
    .toEqual([ira.id]);
});

it("keeps the current active book during later refreshes", async () => {
  listRemovedBooks.mockResolvedValue([{ id: individual.id, accountId: "snap-individual" }]);
  readHosted.mockResolvedValue(hostedSnapshot(ira.id));

  const snapshot = await livePositionsSnapshot(user, { book: ira.id });

  expect(readHosted).toHaveBeenCalledTimes(1);
  expect(snapshot.bookId).toBe(ira.id);
  expect(snapshot.books).toEqual([ira]);
});

it("rebuilds the view locally when the only hosted book has been removed", async () => {
  listRemovedBooks.mockResolvedValue([{ id: individual.id, accountId: "snap-individual" }]);
  readHosted.mockResolvedValue({ ...hostedSnapshot(individual.id), books: [individual] });
  const activeBook = { ...ira, id: "main", title: "Main", source: "manual" };
  const local = { ...hostedSnapshot(activeBook.id), books: [activeBook], brokerage: undefined };
  buildLocal.mockResolvedValue(local);

  await expect(livePositionsSnapshot(user)).resolves.toBe(local);
  expect(buildLocal).toHaveBeenCalledWith({
    user,
    ownerId: user.id,
    bookId: null,
    includeClosed: true,
    includeHistory: false,
  });
});

it("excludes archived account names from Book Impact even when the hosted list still has them", async () => {
  listRemovedBooks.mockResolvedValue([{ id: individual.id, accountId: "snap-individual" }]);
  readHosted.mockResolvedValue({
    ...hostedSnapshot(ira.id),
    persistence: "supabase",
    books: [{ ...individual, openCount: 2 }, ira],
  });

  const book = await loadDashboardBookImpact(user);

  expect(readHosted).toHaveBeenCalledTimes(1);
  expect(book.accounts?.map((account) => account.title)).toEqual(["Schwab IRA"]);
});
