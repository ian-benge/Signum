import { fixturesEnabled } from "@/lib/api/http";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { CHICAGO_TZ, chicagoDateString } from "@/lib/scheduling/chicago-schedule";
import { sundayOfChicagoDate } from "@/lib/market-data/catalyst-calendar";
import { addCalendarDays } from "@/lib/market-data/earnings/window";
import type { SessionUser } from "@/lib/auth/session";
import { getDashboardResearch } from "@/lib/dashboard/research-context";
import { getEnv } from "@/lib/env";
import {
  fixtureDashboard,
  stampFixtureHeadlines,
  type DashboardSnapshot,
} from "@/lib/fixtures/dashboard";
import {
  fixtureSectorRecords,
  fixtureWatchlistRecords,
} from "@/lib/fixtures/watchlists";
import { getMarketDataCache } from "@/lib/market-data/cache";
import { licenseConfigFromEnv } from "@/lib/market-data/licensing";
import {
  inferUsEquitySession,
  runMarketDataRefresh,
} from "@/lib/market-data/refresh-service";
import {
  emptyWatchlistSnapshot,
  fixtureWatchlistSnapshot,
  getWatchlistSnapshot,
  type WatchlistListSource,
} from "@/lib/market-data/watchlist-service";
import { createProviders } from "@/lib/providers/registry";
import { loadOpenPositionTickers } from "@/lib/positions/store";
import {
  getLatestLiveReport,
  isLiveReportsAvailable,
} from "@/lib/reports/live-reports";
import { resolveFirmId } from "@/lib/reports/run-on-demand";
import {
  buildDashboardCoverageDigest,
  emptyDashboardCoverageDigest,
  visibleOverviewLists,
} from "@/lib/watchlists/dashboard-digest";
import {
  listStoredSectors,
  listStoredWatchlists,
} from "@/lib/watchlists/store";
import type { CoverageWatchlist } from "@/lib/watchlists/types";
import type { DashboardWatchlistSnapshot } from "@/lib/market-data/watchlist-types";
import {
  coverageFromCollections,
  getIntelligenceBundle,
} from "@/lib/intelligence/service";
import type {
  IntelligenceBundle,
  QuoteContext,
} from "@/lib/intelligence/types";

function quotesFromWatchlist(
  rows: DashboardWatchlistSnapshot["rows"],
  session?: string | null,
): QuoteContext[] {
  return rows.map((row) => ({
    ticker: row.ticker,
    name: row.name,
    changePercent: row.change1dPercent,
    relativeVolume: row.relativeVolume,
    preMarketChangePercent: row.preMarketChangePercent,
    afterHoursChangePercent: row.afterHoursChangePercent,
    flags: [],
    session: session ?? null,
  }));
}

function compactIntelligence(
  bundle: IntelligenceBundle | null | undefined,
): DashboardSnapshot["intelligence"] {
  if (!bundle) return null;
  return {
    events: bundle.events.slice(0, 24),
    moves: bundle.moves.slice(0, 40),
    gaps: bundle.gaps,
    sources: bundle.sources,
    fetchedAt: bundle.fetchedAt,
    stale: bundle.stale,
  };
}

async function latestLiveReport(
  firmId?: string | null,
): Promise<DashboardSnapshot["latestReport"]> {
  try {
    if (!isLiveReportsAvailable()) return null;
    const first = await getLatestLiveReport(resolveFirmId(firmId));
    if (!first) return null;
    return {
      id: first.id,
      edition: first.edition,
      tradingDate: first.tradingDate,
      status: first.status,
      headlineSummary: first.headlineSummary,
      completedAt: first.completedAt ?? first.tradingDate,
    };
  } catch {
    return null;
  }
}

function toWatchlistSources(lists: CoverageWatchlist[]): WatchlistListSource[] {
  return lists.map((list) => ({
    id: list.id,
    name: list.name,
    isDefault: list.isDefault,
    symbols: list.symbols,
    visibility: list.visibility,
  }));
}

function watchlistSourcesForSelection(input: {
  lists: WatchlistListSource[];
  sectors: Array<{
    id: string;
    name: string;
    symbols: string[];
    archivedAt?: string | null;
    slug?: string | null;
  }>;
  listId?: string | null;
  sectorId?: string | null;
}): { sources: WatchlistListSource[]; selectedId?: string | null } {
  const sector = input.sectorId
    ? (input.sectors.find(
        (row) =>
          !row.archivedAt &&
          (row.id === input.sectorId || row.slug === input.sectorId),
      ) ?? null)
    : null;
  if (!sector) {
    return { sources: input.lists, selectedId: input.sectorId ?? input.listId };
  }
  return {
    sources: [
      ...input.lists,
      {
        id: sector.id,
        name: sector.name,
        isDefault: false,
        symbols: sector.symbols,
        visibility: "shared",
      },
    ],
    selectedId: sector.id,
  };
}

function omitSyntheticWatchlistLists(
  snapshot: DashboardWatchlistSnapshot,
  watchlistIds: Iterable<string>,
): DashboardWatchlistSnapshot {
  const allowed = new Set(watchlistIds);
  return {
    ...snapshot,
    lists: snapshot.lists.filter((list) => allowed.has(list.id)),
  };
}

function unavailableDashboard(
  licenseWarning: string | null,
  extra?: Partial<DashboardSnapshot>,
): DashboardSnapshot {
  const now = new Date().toISOString();
  return {
    asOf: now,
    dataCutoff: now,
    stale: true,
    tape: [],
    movers: [],
    watchlist: emptyWatchlistSnapshot(
      extra?.watchlist?.error ??
        "No market-data cache is available. Run a refresh or wait for the next scheduled refresh.",
    ),
    headlines: [],
    calendar: [],
    providers: [],
    latestReport: null,
    latencyCoverageLabel: "Unavailable",
    feedCoverage: "unknown",
    latencyClass: "unavailable",
    marketSession: inferUsEquitySession(),
    licenseWarning,
    breadthSupported: false,
    breadthExplanation:
      "No market-data cache is available. Run a refresh or wait for the next scheduled refresh.",
    coverage: emptyDashboardCoverageDigest(),
    intelligence: extra?.intelligence ?? null,
    ...extra,
  };
}

function providerList(
  env: ReturnType<typeof getEnv>,
): DashboardSnapshot["providers"] {
  try {
    return createProviders(env)
      .registry.list()
      .map((provider) => ({
        id: provider.id,
        name: provider.name,
        category: provider.category,
        health: provider.health,
        lastSuccessAt: provider.lastSuccessAt ?? null,
      }));
  } catch (error) {
    console.error("createProviders failed for dashboard health list", error);
    return [];
  }
}

// Keep the synthetic calendar's weekdays and Chicago release times intact
// while aligning the sample tape and events with the demo news feed.
export function demoSessionAt(asOf: string) {
  const clock = new Date(asOf);
  const week = sundayOfChicagoDate(chicagoDateString(clock));
  const origin = sundayOfChicagoDate(chicagoDateString(new Date(fixtureDashboard.asOf)));
  const days = (Date.parse(week) - Date.parse(origin)) / 86_400_000;
  return {
    asOf,
    dataCutoff: asOf,
    tape: fixtureDashboard.tape.map((quote) => ({
      ...quote, providerTimestamp: asOf, retrievalTimestamp: asOf,
    })),
    headlines: stampFixtureHeadlines(fixtureDashboard.headlines, clock),
    calendar: fixtureDashboard.calendar.map((event) => {
      const original = new Date(event.scheduledAt);
      const date = addCalendarDays(chicagoDateString(original), days);
      const time = formatInTimeZone(original, CHICAGO_TZ, "HH:mm:ss");
      return {
        ...event,
        scheduledAt: fromZonedTime(date + "T" + time, CHICAGO_TZ).toISOString(),
        providerTimestamp: asOf,
        retrievalTimestamp: asOf,
      };
    }),
  };
}

async function fixtureCoverage(
  user: SessionUser,
  listId?: string | null,
  sectorId?: string | null,
) {
  const lists = fixtureWatchlistRecords(user.id);
  const sectors = fixtureSectorRecords();
  const listSources = toWatchlistSources(visibleOverviewLists(lists, user.id));
  const { sources, selectedId } = watchlistSourcesForSelection({
    lists: listSources,
    sectors,
    listId,
    sectorId,
  });
  const watchlist = omitSyntheticWatchlistLists(
    fixtureWatchlistSnapshot(selectedId, { lists: sources }),
    listSources.map((list) => list.id),
  );
  const inBookTickers = await loadOpenPositionTickers(user.firmId, user.id).catch(
    () => [] as string[],
  );
  const coverage = buildDashboardCoverageDigest({
    user,
    tape: fixtureDashboard.tape,
    lists,
    sectors,
    selectedListId: watchlist.listId,
    inBookTickers,
  });
  return { watchlist, coverage };
}

export async function loadDashboardSnapshot(options: {
  user: SessionUser;
  listId?: string | null;
  sectorId?: string | null;
  live?: boolean;
}): Promise<DashboardSnapshot> {
  const env = getEnv();
  const license = licenseConfigFromEnv(env);
  const licenseWarning =
    license.scope === "single_user_development" || !license.acknowledged
      ? `License scope "${license.scope}" (acknowledged=${license.acknowledged}). Acknowledgement is an operational guardrail, not proof of a license.`
      : null;

  if (fixturesEnabled()) {
    const { watchlist, coverage } = await fixtureCoverage(
      options.user,
      options.listId,
      options.sectorId,
    );
    const intelligence = await getIntelligenceBundle(env, {
      coverageTickers: coverage.coverageSymbolSet,
      quotes: quotesFromWatchlist(watchlist.rows, "regular"),
      session: "regular",
    });
    return {
      ...fixtureDashboard,
      ...demoSessionAt(intelligence.fetchedAt),
      watchlist,
      coverage,
      intelligence: compactIntelligence(intelligence),
      latencyCoverageLabel: "Mock data",
      feedCoverage: "unknown",
      latencyClass: "mock",
      marketSession: "regular",
      licenseWarning:
        license.scope === "single_user_development"
          ? "License scope is single_user_development — shared production surfaces are not authorized."
          : null,
      breadthSupported: true,
      breadthExplanation: null,
    };
  }

  const cache = getMarketDataCache(env);
  let cached = cache.getDashboardSnapshot();
  const lastRefreshAt = cache.getMeta().lastSuccessfulRefreshAt;
  const session = cached?.marketSession ?? inferUsEquitySession();
  const [, storedLists, storedSectors, inBookTickers] = await Promise.all([
    runMarketDataRefresh({
      env,
      // Browser polling may ask for a live view frequently, but vendor cadence is
      // owned by the refresh service. Seed it from cache metadata and only force
      // the cold-cache path so active tabs cannot bypass configured limits.
      force: !cached,
      lastRefreshAt: lastRefreshAt ? new Date(lastRefreshAt) : null,
    }).catch(() => null),
    listStoredWatchlists(options.user).catch(() => ({
      lists: [] as CoverageWatchlist[],
      persistence: "unavailable" as const,
    })),
    listStoredSectors(options.user).catch(() => ({ sectors: [] })),
    loadOpenPositionTickers(options.user.firmId, options.user.id).catch(() => [] as string[]),
  ]);
  cached = cache.getDashboardSnapshot();
  const providers = providerList(env);
  const visible = visibleOverviewLists(storedLists.lists, options.user.id);
  const listSources = toWatchlistSources(visible);
  const { sources, selectedId } = watchlistSourcesForSelection({
    lists: listSources,
    sectors: storedSectors.sectors,
    listId: options.listId,
    sectorId: options.sectorId,
  });
  const persistence = storedLists.persistence;

  async function loadWatchlist(tape: DashboardSnapshot["tape"]) {
    if (persistence === "unavailable") {
      return emptyWatchlistSnapshot(
        "Coverage persistence is not connected in this environment.",
      );
    }
    const snapshot = await getWatchlistSnapshot(env, tape, selectedId, {
      lists: sources,
      useFixtures: false,
      session: cached?.marketSession ?? session,
    });
    return omitSyntheticWatchlistLists(
      snapshot,
      listSources.map((list) => list.id),
    );
  }

  const [watchlist, latestReport] = await Promise.all([
    loadWatchlist(cached?.tape ?? []),
    cached ? latestLiveReport(options.user.firmId) : null,
  ]);
  if (!cached) {
    const research = await getDashboardResearch(env, { priorityTickers: inBookTickers });
    return unavailableDashboard(licenseWarning, {
      headlines: research.headlines,
      calendar: research.calendar,
      intelligence: compactIntelligence(research.intelligence),
      providers,
      watchlist,
      coverage: buildDashboardCoverageDigest({
        user: options.user,
        tape: [],
        lists: storedLists.lists,
        sectors: storedSectors.sectors,
        selectedListId: options.listId ?? watchlist.listId,
        inBookTickers,
      }),
    });
  }

  const coverage = buildDashboardCoverageDigest({
    user: options.user,
    tape: cached.tape,
    lists: storedLists.lists,
    sectors: storedSectors.sectors,
    selectedListId: options.listId ?? watchlist.listId,
    inBookTickers,
  });
  const research = await getDashboardResearch(env, {
    priorityTickers: inBookTickers,
    coverageTickers: coverage.coverageSymbolSet,
    coverage: coverageFromCollections(storedLists.lists, storedSectors.sectors),
    quotes: quotesFromWatchlist(watchlist.rows, cached.marketSession),
    session: cached.marketSession,
  });

  return {
    asOf: cached.asOf,
    dataCutoff: cached.dataCutoff,
    stale: cached.stale,
    tape: cached.tape,
    movers: cached.movers,
    watchlist,
    coverage,
    headlines: research.headlines,
    calendar: research.calendar,
    intelligence: compactIntelligence(research.intelligence),
    providers,
    latestReport,
    moversCoverageNotes:
      cache.getMeta()?.moversCoverageNotes ??
      cached.notes?.find((note) => /mover/i.test(note)) ??
      null,
    universeCoverageLabel: cached.universeCoverageLabel,
    latencyCoverageLabel: cached.latencyCoverageLabel,
    feedCoverage: cached.feedCoverage,
    latencyClass: cached.latencyClass,
    marketSession: cached.marketSession,
    licenseWarning,
    breadthSupported: cached.breadth.supported,
    breadthExplanation: cached.breadth.explanation,
  };
}

export {
  toWatchlistSources,
  watchlistSourcesForSelection,
  omitSyntheticWatchlistLists,
};
