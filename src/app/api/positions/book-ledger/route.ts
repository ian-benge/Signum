import { z } from "zod";
import { handleRouteError, jsonError, jsonOk } from "@/lib/api/http";
import { requirePermission } from "@/lib/auth/authorize";
import { loadOwnBookLedger } from "@/lib/positions/store";

export async function GET(request: Request) {
  try {
    const user = await requirePermission("viewDashboard");
    const book = z
      .uuid()
      .safeParse(new URL(request.url).searchParams.get("book"));
    if (!book.success) return jsonError("Choose a saved book.", 400);
    return jsonOk(await loadOwnBookLedger(user, book.data), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
