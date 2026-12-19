import { z } from "zod";
import { requirePermission } from "@/lib/auth/authorize";
import {
  fixturesEnabled,
  handleRouteError,
  jsonError,
  jsonOk,
} from "@/lib/api/http";
import { earningsReactions } from "@/lib/market-data/earnings/reactions";
import { parseIsoDateOnly } from "@/lib/market-data/earnings/window";
import { chicagoDateString } from "@/lib/scheduling/chicago-schedule";

const schema = z.object({
  ticker: z.string().regex(/^[A-Z][A-Z0-9.]{0,9}$/),
  events: z
    .array(
      z.object({
        reportDate: z
          .string()
          .refine(
            (day) =>
              day === parseIsoDateOnly(day) &&
              day >= "2000-01-01" &&
              day <= chicagoDateString(new Date()),
          ),
        session: z.enum(["amc", "bmo", "during", "unknown"]),
      }),
    )
    .min(1)
    .max(12),
});

export async function GET(request: Request) {
  try {
    await requirePermission("viewDashboard");
    const params = new URL(request.url).searchParams;
    const parsed = schema.safeParse({
      ticker: params.get("ticker"),
      events: params.getAll("event").map((value) => {
        const [reportDate, session] = value.split(":");
        return { reportDate, session };
      }),
    });
    if (!parsed.success) return jsonError("Invalid earnings request.", 400);
    const { ticker, events } = parsed.data;
    return jsonOk(
      fixturesEnabled() ? {} : await earningsReactions(ticker, events),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
