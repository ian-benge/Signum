import { z } from "zod";
import { handleRouteError, jsonError, jsonOk } from "@/lib/api/http";
import { assertAdmin, requirePermission } from "@/lib/auth/authorize";
import { loadDashboardBookImpact } from "@/lib/dashboard/book-impact-load";
import { rateLimit } from "@/lib/desk-intel/rate-limit";
import {
  ARTICLE_LIMIT,
  HOLDINGS_PER_BATCH,
  bookSymbols,
  SYMBOL_PATTERN,
  articleUrl,
  stockMoves,
} from "@/lib/desk-intel/research";
import { ResearchError } from "@/lib/desk-intel/research-provider";
import { runResearch } from "@/lib/desk-intel/research-service";
import { researchStore } from "@/lib/desk-intel/research-store";
import { holdingsNewsTickers } from "@/lib/intelligence/holdings-news";
import { getMarketDataCache } from "@/lib/market-data/cache";
import { localLiveEnabled } from "@/lib/dev/live-data";
import { liveSnapshot } from "@/lib/dev/live-snapshot";
import { quoteChangePercent } from "@/lib/domain/market-math";
import type { NormalizedQuote } from "@/lib/providers/types";

export const maxDuration = 120;
const symbol = z.string().regex(SYMBOL_PATTERN);
const url = z.string().max(2048).transform(articleUrl).pipe(z.string());
const schema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("read"),
    urls: z.array(url).max(160),
    tickers: z.array(symbol).max(81),
  }),
  z.strictObject({
    action: z.literal("research"),
    tickers: z
      .array(symbol)
      .min(1)
      .max(HOLDINGS_PER_BATCH + 1),
    articles: z
      .array(
        z.strictObject({
          url,
          // Accept older clients, but never forward their prose to research.
          title: z.string().min(1).max(400).optional(),
          summary: z.string().max(900).optional(),
          publisher: z.string().max(120).optional(),
          publishedAt: z.iso.datetime(),
          subjects: z.array(symbol).min(1).max(3),
        }),
      )
      .max(ARTICLE_LIMIT),
  }),
]);

const privateResponse = { headers: { "Cache-Control": "private, no-store" } };

async function marketTape() {
  if (localLiveEnabled()) {
    const snapshot = await liveSnapshot<{ tape: NormalizedQuote[] }>(
      "/api/dashboard",
      {},
      AbortSignal.timeout(8_000),
    );
    return snapshot.tape;
  }
  return getMarketDataCache().getDashboardSnapshot()?.tape ?? [];
}

export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin)
      return jsonError("Start research in Signum.", 403);
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return jsonError("Expected JSON.", 415);
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success)
      return jsonError("Invalid desk research request.", 400);
    const input = parsed.data;
    const user =
      input.action === "research"
        ? await assertAdmin()
        : await requirePermission("viewDashboard");
    if (!user.firmId || user.isDemo)
      return jsonError("Sign in to a live workspace to view research.", 403);
    const store = researchStore(user.firmId);
    if (input.action === "read")
      return jsonOk(await runResearch(store, input), privateResponse);

    const requested = new Set(input.tickers);
    const includeMarket = requested.delete("SPY");
    if (requested.size > HOLDINGS_PER_BATCH)
      return jsonError("Too many tickers in this batch.", 400);
    const limit = rateLimit({ key: "desk-research:" + user.firmId, limit: 12 });
    if (!limit.ok)
      return jsonError("Retry in " + limit.retryAfterSec + " seconds.", 429, {
        retryAfterSec: limit.retryAfterSec,
      });
    const [book, tape] = await Promise.all([
      loadDashboardBookImpact(user),
      marketTape().catch(() => []),
    ]);
    if (
      book.ownerLocked ||
      book.usingFixtures ||
      book.persistence === "unavailable"
    )
      return jsonError(
        "Live holdings are unavailable. Refresh the dashboard.",
        409,
      );
    const eligible = new Set(bookSymbols(book));
    const tickers = [...requested].filter((ticker) => eligible.has(ticker));
    if (tickers.length !== requested.size)
      return jsonError("Holdings changed. Refresh and try again.", 409);
    const coverage = new Set(holdingsNewsTickers(tickers));
    const articles = input.articles.flatMap(
      ({ url, publishedAt, subjects }) => {
        const eligibleSubjects = subjects.filter((ticker) =>
          coverage.has(ticker),
        );
        return eligibleSubjects.length
          ? [{ url, publishedAt, subjects: eligibleSubjects }]
          : [];
      },
    );
    const recent = Date.now() - Date.parse(book.asOf);
    const fresh = !book.stale && recent >= -60_000 && recent < 30 * 60_000;
    const changes = new Map(
      (fresh ? stockMoves(book) : []).map((m) => [m.ticker, m.percent]),
    );
    const symbols = includeMarket ? ["SPY", ...tickers] : tickers;
    const moves = symbols.map((ticker) => {
      const quote = tape.find((q) => q.ticker === ticker);
      const age = Date.now() - Date.parse(quote?.providerTimestamp ?? "");
      const current = age >= -60_000 && age < 30 * 60_000;
      return {
        ticker,
        percent:
          changes.get(ticker) ?? (current ? quoteChangePercent(quote) : null),
      };
    });
    moves.sort(
      (a, b) =>
        Number(b.ticker === "SPY") - Number(a.ticker === "SPY") ||
        Math.abs(b.percent ?? 0) - Math.abs(a.percent ?? 0),
    );
    const result = await runResearch(store, {
      action: "research",
      articles,
      moves,
    });
    if (!fresh && requested.size)
      result.note =
        "Book quotes are stale. Only fresh market prices were used to check direction.";
    return jsonOk(result, privateResponse);
  } catch (e) {
    if (e instanceof ResearchError) return jsonError(e.message, 503);
    return handleRouteError(e);
  }
}
