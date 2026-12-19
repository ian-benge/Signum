import type { SessionUser } from "@/lib/auth/session";
import type { MoveExplanation } from "@/lib/intelligence/types";
import {
  combineBookImpact,
  emptyBookImpact,
  type DashboardBookImpact,
} from "@/lib/dashboard/book-impact";
import { buildPositionsSnapshot } from "@/lib/positions/service";
import { localLiveEnabled } from "@/lib/dev/live-data";
import { livePositionsSnapshot } from "@/lib/dev/live-positions-snapshot";

export async function loadDashboardBookImpact(
  user: SessionUser,
  moves: MoveExplanation[] = [],
): Promise<DashboardBookImpact> {
  try {
    if (localLiveEnabled()) {
      const query = { owner: user.id, includeClosed: "0" };
      const first = await livePositionsSnapshot(user, query);
      if (first.ownerId !== user.id) return emptyBookImpact("Your books could not be loaded.");
      const other = await Promise.all(
        first.books
          .filter((book) => book.id !== first.bookId && book.openCount > 0)
          .map(async (book) => {
            const snapshot = await livePositionsSnapshot(user, {
              ...query,
              book: book.id,
            });
            if (snapshot.bookId !== book.id || snapshot.ownerId !== user.id ||
                snapshot.ownerLocked || snapshot.persistence === "unavailable") {
              throw new Error("Book holdings are unavailable.");
            }
            return snapshot;
          }),
      );
      return combineBookImpact([first, ...other], moves);
    }
    const snapshot = await buildPositionsSnapshot({
      user,
      ownerId: user.id,
      includeAllBooks: true,
      includeClosed: false,
      includeHistory: false,
    });
    return combineBookImpact([snapshot], moves);
  } catch {
    return emptyBookImpact("Position blotter is unavailable for the overview.");
  }
}
