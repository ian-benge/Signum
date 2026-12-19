import {
  fixturesEnabled,
  handleRouteError,
  jsonError,
  jsonOk,
} from "@/lib/api/http";
import { requirePermission } from "@/lib/auth/authorize";
import { getEnv } from "@/lib/env";
import { listEdgarIssuers } from "@/lib/providers/edgar/issuer-directory";
import { getRevenueGuidance } from "@/lib/market-data/earnings/revenue-guidance";
import {
  toCanonicalSymbol,
  looksLikeListedTicker,
} from "@/lib/market-data/earnings/symbols";

export async function GET(request: Request) {
  try {
    await requirePermission("viewDashboard");
    const ticker = toCanonicalSymbol(
      new URL(request.url).searchParams.get("ticker"),
    );
    if (!ticker || !looksLikeListedTicker(ticker))
      return jsonError("Invalid ticker.", 400);
    if (fixturesEnabled()) return jsonOk([]);
    const issuer = (await listEdgarIssuers(getEnv())).find(
      (item) => toCanonicalSymbol(item.ticker) === ticker,
    );
    return jsonOk(issuer?.cik ? await getRevenueGuidance(issuer.cik) : [], {
      headers: { "Cache-Control": "private, max-age=900" },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
