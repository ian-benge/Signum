import { handleRouteError, jsonOk } from "@/lib/api/http";
import { requirePermission } from "@/lib/auth/authorize";
import { getEnv } from "@/lib/env";
import { interpretNewsQuery } from "@/lib/desk-intel/service";
import type { DeskIntelWarning } from "@/lib/desk-intel/types";
import { localLiveEnabled } from "@/lib/dev/live-data";
import { liveSnapshot } from "@/lib/dev/live-snapshot";
import {
  EVENT_TYPES,
  type EventType,
  type IntelligenceBundle,
} from "@/lib/intelligence/types";
import {
  coverageFromCollections,
  quotesFromMarketCache,
  searchIntelligence,
} from "@/lib/intelligence/service";
import {
  parseNewsQuery,
  parseTimeWindow,
} from "@/lib/intelligence/search-parse";
import { normalizeNewsTicker } from "@/lib/intelligence/ticker-input";
import {
  findListedIssuers,
  listEdgarIssuers,
} from "@/lib/providers/edgar/issuer-directory";
import { inferUsEquitySession } from "@/lib/market-data/us-session";
import {
  listStoredSectors,
  listStoredWatchlists,
} from "@/lib/watchlists/store";

export const maxDuration = 60;

function asEventType(value: string | null): EventType | null {
  if (!value) return null;
  return (EVENT_TYPES as readonly string[]).includes(value)
    ? (value as EventType)
    : null;
}

export async function GET(request: Request) {
  try {
    const user = await requirePermission("viewDashboard");
    const url = new URL(request.url);
    const q = url.searchParams.get("q") ?? url.searchParams.get("query") ?? "";
    const ticker = url.searchParams.get("ticker");
    const tickersFromParam = (ticker ?? "")
      .split(",")
      .map(normalizeNewsTicker)
      .filter((value): value is string => value != null);
    const eventType = asEventType(url.searchParams.get("type"));
    const theme = url.searchParams.get("theme");
    const source = url.searchParams.get("source");
    const material = url.searchParams.get("material") === "1";
    const since = url.searchParams.get("since") ?? undefined;
    const until = url.searchParams.get("until") ?? undefined;
    const freshness = url.searchParams.get("freshness");
    const ingest = freshness !== "cached";
    const windowLabel = url.searchParams.get("window");
    const windowRange = windowLabel ? parseTimeWindow(windowLabel) : null;
    const limit = Number(url.searchParams.get("limit") ?? "60");

    const env = getEnv();
    const [lists, sectors, startingBundle] = await Promise.all([
      listStoredWatchlists(user).catch(() => ({ lists: [] })),
      listStoredSectors(user).catch(() => ({ sectors: [] })),
      localLiveEnabled(env) && ingest && (q.trim() || tickersFromParam.length)
        ? liveSnapshot<Omit<IntelligenceBundle, "headlines">>(
            "/api/news",
            Object.fromEntries(url.searchParams),
            AbortSignal.timeout(8_000),
          )
            .then((base) => ({ ...base, headlines: [] }))
            .catch(() => null)
        : null,
    ]);
    const coverage = coverageFromCollections(lists.lists, sectors.sectors);
    const session = inferUsEquitySession();
    const exactTicker = normalizeNewsTicker(q);
    const parsed = parseNewsQuery(q, new Date(), session);
    let resolved =
      exactTicker &&
      (q.trim().startsWith("$") || parsed.tickers.includes(exactTicker))
        ? exactTicker
        : null;
    if (
      !resolved &&
      ingest &&
      !user.isDemo &&
      !tickersFromParam.length &&
      !parsed.tickers.length &&
      q.trim() &&
      q.length <= 64 &&
      q.trim().split(/\s+/).length <= 4
    ) {
      const terms = q.trim().toLowerCase();
      const candidates = findListedIssuers(
        await listEdgarIssuers(env).catch(() => []),
        q,
      );
      const named = candidates.filter(
        ({ name }) =>
          name.toLowerCase() === terms ||
          name.toLowerCase().startsWith(`${terms} `),
      );
      resolved =
        candidates.find(({ ticker }) => ticker === exactTicker)?.ticker ??
        (named.length === 1 ? named[0]!.ticker : null);
    }
    const warnings: DeskIntelWarning[] = [];
    const interpreted = resolved
      ? { ...parsed, tickers: [resolved], textTerms: [] }
      : q.trim()
        ? await interpretNewsQuery(user, q, env, warnings).catch(() => {
            warnings.push({
              code: "interpretation_unavailable",
              message: "Using local news search.",
            });
            return null;
          })
        : null;
    const tickers = [
      ...new Set([...tickersFromParam, ...(interpreted?.tickers ?? [])]),
    ];

    const result = await searchIntelligence(
      env,
      q,
      {
        query: q,
        tickers: tickers.length ? tickers : undefined,
        eventTypes: eventType
          ? [eventType]
          : interpreted?.eventTypes.length
            ? interpreted.eventTypes
            : undefined,
        themes: theme
          ? [theme]
          : interpreted?.themes.length
            ? interpreted.themes
            : undefined,
        sources: source ? [source] : undefined,
        materialOnly: material || Boolean(interpreted?.materialOnly),
        since: since ?? windowRange?.start,
        until: until ?? windowRange?.end,
        limit: Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 100) : 60,
      },
      {
        coverage,
        coverageTickers: coverage.map((row) => row.ticker),
        quotes: quotesFromMarketCache(),
        session,
        ingest,
        parsed: interpreted ?? undefined,
        startingBundle,
      },
    );

    return jsonOk(
      {
        query: q,
        parsed: result.parsed,
        interpretation: {
          method: !resolved && interpreted ? "model" : "rules",
          warnings,
        },
        events: result.events,
        moves: result.moves,
        gaps: result.bundle.gaps,
        sources: result.bundle.sources,
        coverageTickers: [...new Set(coverage.map((row) => row.ticker))],
        fetchedAt: result.bundle.fetchedAt,
        stale: result.bundle.stale,
      },
      { headers: { "Cache-Control": "private, max-age=0, must-revalidate" } },
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
