import type { SessionUser } from "@/lib/auth/session";
import { listRemovedBrokerageBooks } from "@/lib/brokerage/store";
import { resolveBookId } from "@/lib/positions/books";
import { buildPositionsSnapshot } from "@/lib/positions/service";
import type { PositionsSnapshot } from "@/lib/positions/types";
import { liveSnapshot } from "./live-snapshot";

export async function livePositionsSnapshot(
  user: SessionUser,
  query: {
    owner?: string | null;
    book?: string | null;
    includeClosed?: string | null;
    includeHistory?: string | null;
  } = {},
): Promise<PositionsSnapshot> {
  let snapshot = await liveSnapshot<PositionsSnapshot>("/api/positions", query);
  const ownerId = snapshot.ownerId;
  const removedIds = new Set(
    (await listRemovedBrokerageBooks(user, ownerId)).map((book) => book.id),
  );
  if (!removedIds.size) return snapshot;

  // An older hosted release can still serve a removed book as its default.
  if (removedIds.has(snapshot.bookId)) {
    const book = resolveBookId(null, snapshot.books.filter((row) => !removedIds.has(row.id)));
    if (book) {
      snapshot = await liveSnapshot<PositionsSnapshot>("/api/positions", {
        ...query,
        owner: ownerId,
        book,
      });
    }
    if (!book || snapshot.bookId !== book || snapshot.ownerId !== ownerId) {
      return buildPositionsSnapshot({
        user,
        ownerId,
        bookId: book || null,
        includeClosed: query.includeClosed == null || query.includeClosed === "1",
        includeHistory: query.includeHistory === "1",
      });
    }
  }

  return {
    ...snapshot,
    books: snapshot.books.filter((book) => !removedIds.has(book.id)),
    brokerage: snapshot.brokerage && {
      ...snapshot.brokerage,
      connections: snapshot.brokerage.connections.map((connection) => ({
        ...connection,
        accounts: connection.accounts.filter(
          (account) => !account.bookId || !removedIds.has(account.bookId),
        ),
      })),
    },
  };
}
