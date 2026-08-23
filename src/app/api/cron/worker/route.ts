import {
  handleRouteError,
  jsonError,
  jsonOk,
  fixturesEnabled,
} from "@/lib/api/http";
import { authorizeScheduledCron } from "@/lib/brokerage/cron-auth";
import { advanceActiveReportRuns } from "@/lib/reports/enqueue";

export async function GET(request: Request) {
  return POST(request);
}

export async function POST(request: Request) {
  try {
    if (!(await authorizeScheduledCron(request))) {
      return jsonError("Unauthorized", 401);
    }

    const jobs = await advanceActiveReportRuns(new Date());

    return jsonOk({
      ok: true,
      mode: fixturesEnabled() ? "demo" : "live",
      continued: jobs.continued,
      completed: jobs.completed,
      failed: jobs.failed,
      heldForPublish: jobs.heldForPublish,
      notes: jobs.notes,
      at: new Date().toISOString(),
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
