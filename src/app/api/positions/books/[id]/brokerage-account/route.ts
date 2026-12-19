import { handleRouteError, jsonError, jsonOk } from "@/lib/api/http";
import { requirePermission } from "@/lib/auth/authorize";
import { removeStoredBrokerageAccount } from "@/lib/brokerage/store";
import { positionMutationSnapshot } from "@/lib/positions/mutation-snapshot";
import { resolvePersistenceMode } from "@/lib/positions/store";
import { z } from "zod";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requirePermission("editPositions");
    const { id } = await context.params;
    if (!z.uuid().safeParse(id).success) return jsonError("Invalid book id.", 400);
    if (resolvePersistenceMode(user) !== "supabase") {
      return jsonError("Removing a brokerage account requires a live workspace.", 503);
    }

    await removeStoredBrokerageAccount(user, id);
    const snapshot = await positionMutationSnapshot(user, {
      createdBy: user.id,
      bookId: null,
    });
    return jsonOk({ snapshot });
  } catch (error) {
    return handleRouteError(error);
  }
}
