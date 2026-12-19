import {
  fixturesEnabled,
  handleRouteError,
  jsonError,
  jsonOk,
} from "@/lib/api/http";
import { requirePermission } from "@/lib/auth/authorize";
import { getEnv } from "@/lib/env";
import {
  earningsWeek,
  earningsForTicker,
} from "@/lib/market-data/earnings/nasdaq";
import {
  looksLikeListedTicker,
  toCanonicalSymbol,
} from "@/lib/market-data/earnings/symbols";
import {
  mondayOfChicagoWeek,
  parseIsoDateOnly,
} from "@/lib/market-data/earnings/window";
import {
  findListedIssuers,
  listEdgarIssuers,
} from "@/lib/providers/edgar/issuer-directory";
import { getNasdaqListings } from "@/lib/providers/nasdaq/listings";

export async function GET(request: Request) {
  try {
    await requirePermission("viewDashboard");
    const params = new URL(request.url).searchParams;
    const week = params.get("week");
    const q = params.get("q")?.trim();
    const options = { headers: { "Cache-Control": "private, no-store" } };
    const fixtures = fixturesEnabled();
    if (params.get("listings") === "nasdaq") {
      // Nasdaq-listed companies present in the demo earnings calendar.
      const symbols = fixtures
        ? ["NVDA", "AMZN", "WMT"]
        : [...(await getNasdaqListings())];
      return jsonOk(symbols, {
        headers: { "Cache-Control": "private, max-age=3600" },
      });
    }
    if (week && parseIsoDateOnly(week) === week) {
      return jsonOk(
        fixtures
          ? { reports: [], partial: false }
          : await earningsWeek(mondayOfChicagoWeek(week)),
        options,
      );
    }
    if (!q || q.length > 80) return jsonError("Enter a date or company.", 400);
    if (fixtures) return jsonOk(null, options);
    const [listings, issuers] = await Promise.all([
      getNasdaqListings(),
      listEdgarIssuers(getEnv()).catch(() => []),
    ]);
    const querySymbol = toCanonicalSymbol(q);
    const exact = issuers.find(
      (row) => toCanonicalSymbol(row.ticker) === querySymbol,
    );
    const matches = findListedIssuers(
      issuers.filter((row) =>
        listings.has(toCanonicalSymbol(row.ticker) ?? ""),
      ),
      q,
    );
    const issuer =
      exact ??
      matches.find((row) => row.name.toLowerCase().includes(q.toLowerCase()));
    const symbol = toCanonicalSymbol(issuer?.ticker ?? q);
    if (!symbol || !looksLikeListedTicker(symbol) || !listings.has(symbol)) {
      return jsonOk(null, options);
    }
    return jsonOk(
      await earningsForTicker(symbol, issuer?.name ?? null),
      options,
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
