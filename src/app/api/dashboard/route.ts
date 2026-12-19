import { handleRouteError, jsonOk } from "@/lib/api/http";
import { requirePermission } from "@/lib/auth/authorize";
import { loadDashboardBookImpact } from "@/lib/dashboard/book-impact-load";
import { loadDashboardSnapshot } from "@/lib/dashboard/snapshot";

export async function GET(request?: Request) {
  const start = performance.now();
  try {
    const user = await requirePermission("viewDashboard");
    const url = request ? new URL(request.url) : null;
    if (url?.searchParams.get("view") === "book") {
      const book = await loadDashboardBookImpact(user);
      return jsonOk(book, { headers: { "Cache-Control": "private, no-store" } });
    }
    const live = url?.searchParams.get("live") === "1";
    const listId = url?.searchParams.get("listId");
    const sectorId = url?.searchParams.get("sectorId");
    const payload = await loadDashboardSnapshot({
      user,
      live,
      listId,
      sectorId,
    });
    return jsonOk(payload, {
      headers: {
        "Cache-Control": "private, no-store",
        "Server-Timing": `dashboard;dur=${(performance.now() - start).toFixed(1)}`,
      },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
