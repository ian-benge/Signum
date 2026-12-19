import type { SessionUser } from "@/lib/auth/session";
import { localLiveEnabled } from "@/lib/dev/live-data";
import { livePositionsSnapshot } from "@/lib/dev/live-positions-snapshot";
import { buildPositionsSnapshot } from "./service";
import type { PositionRecord } from "./types";

export async function positionMutationSnapshot(
  user: SessionUser,
  position: Pick<PositionRecord, "createdBy" | "bookId">,
) {
  if (localLiveEnabled()) {
    try {
      return await livePositionsSnapshot(user, {
        owner: position.createdBy,
        book: position.bookId,
        includeClosed: "1",
      });
    } catch {
      // The write is already committed. Return the updated blotter even if
      // the hosted market marks are temporarily unavailable.
    }
  }
  return buildPositionsSnapshot({
    user,
    includeClosed: true,
    ownerId: position.createdBy,
    bookId: position.bookId,
  });
}
