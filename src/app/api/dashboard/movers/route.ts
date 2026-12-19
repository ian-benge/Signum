import { handleRouteError, jsonError, jsonOk } from "@/lib/api/http";
import { requirePermission } from "@/lib/auth/authorize";
import { loadNasdaqMovers } from "@/lib/dashboard/nasdaq-movers";
import { getEnv } from "@/lib/env";
import {
  assertSurfaceAllowed,
  licenseConfigFromEnv,
} from "@/lib/market-data/licensing";
import { EntitlementError } from "@/lib/market-data/schemas";

export const maxDuration = 60;

export async function GET() {
  try {
    const user = await requirePermission("viewDashboard");
    assertSurfaceAllowed(licenseConfigFromEnv(getEnv()), "dashboard_display");
    const data = await loadNasdaqMovers(user.isDemo).catch(() => null);
    if (!data)
      return jsonError(
        "Nasdaq listings or prices are unavailable. Try again.",
        503,
      );
    return jsonOk(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof EntitlementError)
      return jsonError(error.message, 403, { code: error.code });
    return handleRouteError(error);
  }
}
