import {
  fixturesEnabled,
  handleRouteError,
  jsonError,
  jsonOk,
} from "@/lib/api/http";
import { authorizeScheduledCron } from "@/lib/brokerage/cron-auth";
import { getEnv } from "@/lib/env";
import { getScheduledDeskIntel } from "@/lib/desk-intel/service";
import { loadCronDeskPack } from "@/lib/desk-intel/context";
import { scheduleUnexplainedBookAlerts } from "@/lib/desk-intel/book-alerts";
import { DEFAULT_FIRM_UUID } from "@/lib/reports/editions";

export const maxDuration = 60;

export async function GET(request: Request) {
  return POST(request);
}

export async function POST(request: Request) {
  try {
    if (!(await authorizeScheduledCron(request))) {
      return jsonError("Unauthorized", 401);
    }
    if (fixturesEnabled()) {
      return jsonOk({ ok: true, mode: "demo", brief: "skipped" });
    }
    const env = getEnv();
    const pack = await loadCronDeskPack(env);
    const firmId = env.FIRM_ID ?? DEFAULT_FIRM_UUID;
    const [envelope, risk] = await getScheduledDeskIntel(firmId, pack, env);
    scheduleUnexplainedBookAlerts({ firmId, pack, risk: risk.data });
    return jsonOk({
      ok: true,
      method: envelope.method,
      sessionCached: envelope.cached,
      bookCached: risk.cached,
      evidenceHash: envelope.evidenceHash,
      warnings: envelope.warnings.map((row) => row.code),
      newsEvents: pack.events.length,
      calendarItems: pack.calendar.length,
      bookUnexplained: risk.data.items.filter((item) => item.kind === "unexplained_move")
        .length,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
