import { z } from "zod";
import { handleRouteError, jsonError, jsonOk } from "@/lib/api/http";
import { assertAdmin } from "@/lib/auth/authorize";
import {
  discoveryGroups,
  heatmapKey,
  proposalSchema,
  SCAN_SIZE,
  scanCompanies,
  scanThemes,
  themeReview,
  verifyTheme,
  verifyProposals,
} from "@/lib/dashboard/sector-discovery";
import { rateLimit } from "@/lib/desk-intel/rate-limit";
import {
  appendDiscoveredCompanies,
  createStoredSector,
  listStoredSectors,
} from "@/lib/watchlists/store";
import { MAX_SECTORS } from "@/lib/watchlists/symbols";

export const maxDuration = 120;

const requestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("plan") }),
  z.object({ action: z.literal("themes"), topic: z.string().trim().max(160) }),
  z.object({ action: z.literal("createTheme"), theme: themeReview }),
  z.object({
    action: z.literal("scan"),
    ids: z.array(z.string().min(1).max(128)).min(1).max(SCAN_SIZE),
  }),
  z.object({
    action: z.literal("apply"),
    proposals: z
      .array(proposalSchema)
      .min(1)
      .max(2 * MAX_SECTORS),
  }),
]);

export async function POST(request: Request) {
  try {
    const user = await assertAdmin();
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin)
      return jsonError("Start this search in Signum.", 403);
    if (user.isDemo || !user.firmId)
      return jsonError("Sign in to a live workspace to update coverage.", 403);
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    ) {
      return jsonError("Expected a JSON request.", 415);
    }
    const result = requestSchema.safeParse(
      await request.json().catch(() => null),
    );
    if (!result.success)
      return jsonError("Invalid heatmap review request.", 400);
    heatmapKey();
    const input = result.data;
    if (input.action === "apply") verifyProposals(user, input.proposals);
    const { sectors, persistence } = await listStoredSectors(user);
    if (persistence !== "supabase")
      return jsonError("Shared coverage is unavailable. Try again later.", 503);
    const groups = discoveryGroups(sectors);
    if (input.action === "createTheme") {
      const theme = input.theme;
      verifyTheme(user, theme, sectors);
      const created = await createStoredSector(
        user,
        {
          name: theme.name,
          description: theme.thesis,
          sourceUrl: theme.source,
          kind: "theme",
          symbols: theme.companies.map((company) => company.ticker),
        },
        theme.companies,
      );
      return jsonOk({ id: created.id, name: created.name });
    }
    if (input.action === "plan") {
      return jsonOk({
        groups: groups.map(({ id, name }) => ({ id, name })),
        batchSize: SCAN_SIZE,
      });
    }
    if (input.action === "apply") {
      return jsonOk({
        added: await appendDiscoveredCompanies(groups, input.proposals),
      });
    }
    const limit = rateLimit({ key: "heatmap-search:" + user.id, limit: 12 });
    if (!limit.ok)
      return jsonError(
        "Too many searches. Retry in " + limit.retryAfterSec + " seconds.",
        429,
      );
    if (input.action === "themes") {
      return jsonOk(
        await scanThemes(user, groups, input.topic, request.signal),
      );
    }
    const batch = groups.filter((group) => input.ids.includes(group.id));
    if (batch.length !== input.ids.length)
      return jsonError("Coverage has changed. Start a new search.", 409);
    return jsonOk(await scanCompanies(user, batch, request.signal));
  } catch (error) {
    return handleRouteError(error);
  }
}
