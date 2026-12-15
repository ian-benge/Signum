import { handleRouteError, jsonError, jsonOk } from "@/lib/api/http";
import { requirePermission } from "@/lib/auth/authorize";
import { buildPositionsSnapshot } from "@/lib/positions/service";
import { resolvePersistenceMode } from "@/lib/positions/store";
import { loadBrokerageSnapshot, syncBrokerageHoldings } from "@/lib/brokerage/sync";
import { resolveFirmBrokerageOwner } from "@/lib/brokerage/jobs";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const user = await requirePermission("editPositions");
    if (resolvePersistenceMode(user) !== "supabase") {
      return jsonError(
        "Brokerage sync requires a live workspace with saved books.",
        503,
      );
    }
    const url = new URL(request.url);
    const ownerId = url.searchParams.get("owner") ?? user.id;
    const owner = await resolveFirmBrokerageOwner(user, ownerId);
    const bookId = url.searchParams.get("book");
    const live = url.searchParams.get("live") === "1";
    const result = await syncBrokerageHoldings(
      owner,
      live ? { historyLookback: false, live: true } : undefined,
    );
    const snapshot = await buildPositionsSnapshot({
      user,
      includeClosed: true,
      includeHistory: false,
      ownerId: owner.id,
      bookId,
    });
    return jsonOk({
      ...result,
      brokerage:
        snapshot.ownerId === owner.id && snapshot.brokerage
          ? snapshot.brokerage
          : await loadBrokerageSnapshot(user, owner.id),
      snapshot,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
