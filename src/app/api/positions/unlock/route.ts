import { handleRouteError, jsonError, jsonOk } from "@/lib/api/http";
import { requirePermission } from "@/lib/auth/authorize";
import { UNASSIGNED_OWNER_ID } from "@/lib/positions/owners";
import { OwnerUnlockSchema } from "@/lib/positions/schemas";
import { buildPositionsSnapshot } from "@/lib/positions/service";
import { listPositionOwners } from "@/lib/positions/store";

/** @deprecated Desk blotters are visible to firm members without a secret. */
export async function POST(request: Request) {
  try {
    const user = await requirePermission("viewDashboard");
    const parsed = OwnerUnlockSchema.safeParse(
      await request.json().catch(() => null),
    );
    const ownerId = parsed.success ? parsed.data.ownerId : user.id;
    if (ownerId === UNASSIGNED_OWNER_ID) {
      return jsonError("Unassigned lots are not a teammate blotter.", 403);
    }
    if (ownerId !== user.id) {
      const team = await listPositionOwners(user);
      if (!team.some((member) => member.id === ownerId)) {
        return jsonError("That teammate is not on this desk.", 404);
      }
    }
    const snapshot = await buildPositionsSnapshot({
      user,
      includeClosed: true,
      ownerId,
    });
    return jsonOk(snapshot);
  } catch (error) {
    return handleRouteError(error);
  }
}
