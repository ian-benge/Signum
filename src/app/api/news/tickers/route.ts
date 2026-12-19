import { handleRouteError, jsonOk } from "@/lib/api/http";
import { requirePermission } from "@/lib/auth/authorize";
import { getEnv } from "@/lib/env";
import { findListedIssuers, listEdgarIssuers } from "@/lib/providers/edgar/issuer-directory";

export async function GET(request: Request) {
  try {
    const user = await requirePermission("viewDashboard");
    const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
    if (query.length < 2 || query.length > 80 || user.isDemo) {
      return jsonOk({ issuers: [] });
    }
    return jsonOk({ issuers: findListedIssuers(await listEdgarIssuers(getEnv()), query) }, {
      headers: { "Cache-Control": "private, max-age=60" },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
