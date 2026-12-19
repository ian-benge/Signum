import { z } from "zod";
import { handleRouteError, jsonError, jsonOk } from "@/lib/api/http";
import { requirePermission } from "@/lib/auth/authorize";
import { listClosedTradeHistory } from "@/lib/positions/store";

const querySchema = z.object({
  bookId: z.uuid(),
  page: z.coerce.number().int().positive().default(1),
  from: z.iso.date().optional(),
  through: z.iso.date().optional(),
});

export async function GET(request: Request) {
  try {
    const user = await requirePermission("viewDashboard");
    const query = new URL(request.url).searchParams;
    const parsed = querySchema.safeParse({
      bookId: query.get("book"),
      page: query.get("page") ?? undefined,
      from: query.get("from") ?? undefined,
      through: query.get("through") ?? undefined,
    });
    if (!parsed.success)
      return jsonError("Choose a book and valid dates.", 400);
    const { from, through } = parsed.data;
    if (from && through && from > through) {
      return jsonError(
        "The start date must be before or on the end date.",
        400,
      );
    }
    const history = await listClosedTradeHistory(user, parsed.data);
    return jsonOk(history, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
