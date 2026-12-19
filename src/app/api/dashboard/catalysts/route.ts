import {
  fixturesEnabled,
  handleRouteError,
  jsonError,
  jsonOk,
} from "@/lib/api/http";
import { requirePermission } from "@/lib/auth/authorize";
import { getEnv } from "@/lib/env";
import { sundayOfChicagoDate } from "@/lib/market-data/catalyst-calendar";
import { loadCatalystWeek } from "@/lib/market-data/catalyst-week";
import { parseIsoDateOnly } from "@/lib/market-data/earnings/window";

export async function GET(request: Request) {
  try {
    await requirePermission("viewDashboard");
    const raw = new URL(request.url).searchParams.get("week");
    const date = parseIsoDateOnly(raw);
    if (!date || raw !== date)
      return jsonError("Enter a valid calendar date.", 400);
    const week = sundayOfChicagoDate(date);
    const result = fixturesEnabled()
      ? { events: [], partial: false }
      : await loadCatalystWeek(week, getEnv().FINNHUB_API_KEY);
    return jsonOk(
      { week, ...result },
      {
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
