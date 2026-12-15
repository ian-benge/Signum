"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BookImpactStrip } from "@/components/dashboard/BookImpactStrip";
import { CatalystCalendar } from "@/components/dashboard/CatalystCalendar";
import { DivergenceNotes } from "@/components/dashboard/DivergenceNotes";
import { EarningsCalendar } from "@/components/dashboard/EarningsCalendar";
import { FedWatchPanel } from "@/components/dashboard/FedWatchPanel";
import { FocusContextPanel } from "@/components/dashboard/FocusContextPanel";
import { HeadlineFeed } from "@/components/dashboard/HeadlineFeed";
import { MaterialMoversPanel } from "@/components/dashboard/MaterialMoversPanel";
import { MarketChart } from "@/components/dashboard/MarketChart";
import { OverviewTicker } from "@/components/dashboard/OverviewTicker";
import { OverviewStatusChrome } from "@/components/dashboard/OverviewStatusChrome";
import { SectorHeatmap } from "@/components/dashboard/SectorHeatmap";
import { ThemeTape } from "@/components/dashboard/ThemeTape";
import { WatchlistTable } from "@/components/dashboard/WatchlistTable";
import { DashboardMarketBoard } from "@/components/dashboard/DashboardMarketBoard";
import { SessionIntelligence } from "@/components/intel/SessionIntelligence";
import { StaleBanner } from "@/components/ui/StaleBanner";
import {
  attachMovesToBookImpact,
  emptyBookImpact,
  isBookImpact,
  type DashboardBookImpact,
} from "@/lib/dashboard/book-impact";
import { pollWhileVisible } from "@/lib/dashboard/visible-poll";
import { buildFocusContext } from "@/lib/dashboard/focus-context";
import type { DashboardSnapshot } from "@/lib/fixtures/dashboard";
import { buildAttentionItems } from "@/lib/market-data/overview-attention";
import {
  buildFactorTiles,
  buildSectorHeatmap,
  buildSharedMarketAnalytics,
  overviewDivergenceNotes,
} from "@/lib/market-data/overview-analytics";
import { joinMaterialMovers } from "@/lib/market-data/overview-movers";
import { attributeMoves } from "@/lib/intelligence/attribution";
import { detectSignificantMove } from "@/lib/intelligence/move-detect";
import { calculateMarketPulse } from "@/lib/market-data/market-pulse";
import {
  initialCoveragePick,
  sameCoveragePick,
  watchlistForPick,
  type CoveragePick,
} from "@/lib/dashboard/coverage-pick";
import type { DashboardWatchlistSnapshot } from "@/lib/market-data/watchlist-types";
import { cn } from "@/lib/utils/cn";

const LIVE_POLL_MS = 15_000;
const BOOK_POLL_MS = 30_000;

export function LiveMarketOverview({
  initial,
  initialBookImpact,
  selectedSymbol,
  selectedListId,
  selectedSectorId,
  live,
  pulseLoading = false,
  chartMode,
}: {
  initial: DashboardSnapshot;
  initialBookImpact?: DashboardBookImpact;
  selectedSymbol: string;
  selectedListId?: string;
  selectedSectorId?: string;
  live: boolean;
  pulseLoading?: boolean;
  chartMode: "mock" | "provider" | "unavailable";
}) {
  const [data, setData] = useState(initial);
  const [book, setBook] = useState<DashboardBookImpact>(
    () => initialBookImpact ?? emptyBookImpact(null),
  );
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [focusSymbol, setFocusSymbol] = useState(selectedSymbol);
  const [listOverride, setListOverride] =
    useState<DashboardWatchlistSnapshot | null>(null);
  const [pick, setPick] = useState<CoveragePick | null>(() =>
    initialCoveragePick(
      selectedSectorId,
      selectedListId,
      initial.watchlist?.listId,
    ),
  );
  const pickRef = useRef<CoveragePick | null>(pick);
  const initialPick = useRef(pick);
  const collectionRequest = useRef<AbortController | null>(null);
  const [collectionError, setCollectionError] = useState<string | null>(null);
  useEffect(() => () => collectionRequest.current?.abort(), []);

  function selectSymbol(ticker: string) {
    setFocusSymbol(ticker);
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.set("symbol", ticker);
    window.history.replaceState({}, "", url);
  }

  function writePick(next: CoveragePick | null) {
    pickRef.current = next;
    setPick(next);
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (next?.type === "sector") {
      url.searchParams.set("sectorId", next.id);
      url.searchParams.delete("listId");
    } else if (next?.id) {
      url.searchParams.set("listId", next.id);
      url.searchParams.delete("sectorId");
    } else {
      url.searchParams.delete("listId");
      url.searchParams.delete("sectorId");
    }
    window.history.replaceState({}, "", url);
  }

  useEffect(() => {
    if (!live) return;
    // The server already assembled a snapshot at entry. A collection
    // change needs an immediate refresh, but not a second watchlist fetch.
    const delay = pick === initialPick.current && !initial.stale ? LIVE_POLL_MS : 0;
    return pollWhileVisible(async (signal) => {
      try {
        const params = new URLSearchParams({ live: "1" });
        if (pick?.type === "sector") params.set("sectorId", pick.id);
        else if (pick?.id) params.set("listId", pick.id);
        const response = await fetch(`/api/dashboard?${params.toString()}`, {
          cache: "no-store",
          signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
        });
        if (signal.aborted || pickRef.current !== pick) return;
        if (!response.ok) {
          setRefreshError(
            `Live refresh failed (${response.status}). Showing last successful snapshot.`,
          );
          return;
        }
        const next = (await response.json()) as DashboardSnapshot;
        if (signal.aborted || pickRef.current !== pick) return;
        setData(next);
        setRefreshError(null);
        setCollectionError(pick && next.watchlist?.listId !== pick.id
          ? "Selected coverage is unavailable."
          : null);
      } catch {
        if (!signal.aborted && pickRef.current === pick) {
          setRefreshError(
            "Live refresh failed. Showing last successful snapshot. Tape, news, and calendars keep their own source labels.",
          );
        }
      }
    }, LIVE_POLL_MS, delay);
  }, [live, pick, initial.stale]);

  useEffect(() => {
    if (!live) return;
    return pollWhileVisible(async (signal) => {
      try {
        const response = await fetch("/api/dashboard?view=book", {
          cache: "no-store",
          signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
        });
        if (signal.aborted) return;
        if (response.status === 401 || response.status === 403) {
          setBook(emptyBookImpact("Sign in again to view the book."));
          return;
        }
        if (!response.ok) {
          setBook((prev) => ({
            ...prev,
            error: `Book refresh failed (${response.status}). Showing last successful blotter.`,
            stale: true,
          }));
          return;
        }
        const payload: unknown = await response.json();
        if (signal.aborted) return;
        if (!isBookImpact(payload)) {
          setBook((prev) => ({
            ...prev,
            error:
              "Book refresh returned an incomplete blotter. Showing last successful data.",
            stale: true,
          }));
          return;
        }
        setBook(payload);
      } catch {
        if (!signal.aborted) {
          setBook((prev) => ({
            ...prev,
            error: "Book refresh failed. Showing last successful blotter.",
            stale: true,
          }));
        }
      }
    }, BOOK_POLL_MS, initialBookImpact ? BOOK_POLL_MS : 0);
  }, [live, initialBookImpact]);

  async function selectCollection(next: CoveragePick) {
    if (sameCoveragePick(next, pickRef.current) && !collectionError) return;
    collectionRequest.current?.abort();
    setCollectionError(null);
    writePick(next);
    if (live) return;
    const controller = new AbortController();
    collectionRequest.current = controller;
    try {
      const params =
        next.type === "sector"
          ? `sectorId=${encodeURIComponent(next.id)}`
          : `listId=${encodeURIComponent(next.id)}`;
      const response = await fetch(`/api/market/watchlist?${params}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Unavailable");
      const result = (await response.json()) as DashboardWatchlistSnapshot;
      if (result.listId !== next.id) throw new Error("Coverage mismatch");
      if (!controller.signal.aborted) setListOverride(result);
    } catch {
      if (!controller.signal.aborted) setCollectionError("Selected coverage is unavailable.");
    }
  }

  const current = watchlistForPick(pick, listOverride, data.watchlist);
  const watchlist = useMemo(() => {
    if (!pick || !current || current.listId === pick.id) return current;
    return {
      ...current,
      listId: pick.id,
      listName: "Selected coverage",
      rows: [],
      symbols: [],
      quotedCount: 0,
      requestedCount: 0,
      stale: true,
      error: collectionError ?? refreshError ?? "Loading coverage…",
    };
  }, [collectionError, current, pick, refreshError]);
  const bookDigest = useMemo(
    () => attachMovesToBookImpact(book, data.intelligence?.moves ?? []),
    [book, data.intelligence?.moves],
  );
  const inBookTickers = data.coverage?.inBookTickers?.length
    ? data.coverage.inBookTickers
    : bookDigest.openTickers;

  const watchlistMoves = useMemo(() => {
    const events = data.intelligence?.events ?? [];
    const server = data.intelligence?.moves ?? [];
    if (!watchlist?.rows?.length) return server;
    const quotes = watchlist.rows.map((row) => ({
      ticker: row.ticker,
      changePercent: row.change1dPercent,
      relativeVolume: row.relativeVolume,
      preMarketChangePercent: row.preMarketChangePercent,
      afterHoursChangePercent: row.afterHoursChangePercent,
      flags: [],
      session: data.marketSession ?? null,
    }));
    const significant = quotes.filter(
      (quote) => detectSignificantMove(quote).significant,
    );
    if (!significant.length) return [];
    if (!events.length) {
      return server.filter((row) =>
        significant.some(
          (quote) => quote.ticker.toUpperCase() === row.ticker.toUpperCase(),
        ),
      );
    }
    return attributeMoves(significant, events, data.marketSession);
  }, [watchlist, data.intelligence, data.marketSession]);

  const unhealthyCount = data.providers.filter(
    (provider) => provider.health === "degraded" || provider.health === "down",
  ).length;
  const stale = data.stale || Boolean(refreshError);
  const latencyClass = stale && data.latencyClass !== "unavailable" ? "stale" : data.latencyClass;
  const coverageLabel = refreshError ? "Last snapshot · stale" : data.latencyCoverageLabel;

  const shared = useMemo(
    () => buildSharedMarketAnalytics({ quotes: data.tape }),
    [data.tape],
  );
  const tapeChangeByTicker = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const quote of data.tape) {
      map.set(quote.ticker.toUpperCase(), quote.changePercent ?? null);
    }
    return map;
  }, [data.tape]);
  const movers = useMemo(
    () =>
      joinMaterialMovers(
        data.movers,
        data.headlines,
        data.marketSession,
        data.moversCoverageNotes,
        data.intelligence?.moves,
      ),
    [
      data.headlines,
      data.intelligence?.moves,
      data.marketSession,
      data.movers,
      data.moversCoverageNotes,
    ],
  );
  const sectors = useMemo(() => buildSectorHeatmap(data.tape), [data.tape]);
  const factors = useMemo(() => buildFactorTiles(data.tape), [data.tape]);
  const pulse = useMemo(
    () =>
      calculateMarketPulse({
        quotes: data.tape,
        asOf: data.asOf,
        marketSession: data.marketSession,
        latencyClass,
        feedCoverage: data.feedCoverage,
        coverageLabel,
        breadthSupported: data.breadthSupported,
      }),
    [
      data.asOf,
      data.breadthSupported,
      data.feedCoverage,
      latencyClass,
      coverageLabel,
      data.marketSession,
      data.tape,
    ],
  );
  const attention = useMemo(
    () =>
      buildAttentionItems({
        drivers: pulse.drivers,
        movers,
        sectors,
        spyChange: shared.spyChange,
        watchlist: watchlist?.rows,
        calendar: data.calendar,
        asOf: data.asOf,
        coverage: data.coverage,
        marketSession: data.marketSession,
        book: bookDigest,
      }),
    [
      bookDigest,
      data.asOf,
      data.calendar,
      data.coverage,
      data.marketSession,
      movers,
      pulse.drivers,
      sectors,
      shared.spyChange,
      watchlist?.rows,
    ],
  );
  const divergence = useMemo(
    () => overviewDivergenceNotes(shared.variantViews),
    [shared.variantViews],
  );
  const focus = useMemo(
    () =>
      buildFocusContext({
        ticker: focusSymbol,
        tape: data.tape,
        watchlist,
        coverage: data.coverage,
        movers,
        headlines: data.headlines,
        explanations: watchlistMoves,
        book: bookDigest,
      }),
    [
      bookDigest,
      data.coverage,
      data.headlines,
      data.tape,
      focusSymbol,
      movers,
      watchlist,
      watchlistMoves,
    ],
  );

  const rotationAside =
    divergence.length > 0 ||
    (data.coverage?.deskSectors ?? []).some(
      (row) => row.kind === "theme" && row.quotedCount > 0,
    );

  return (
    <div className="space-y-3">
      <OverviewStatusChrome
        session={data.marketSession}
        asOf={data.asOf}
        coverageLabel={coverageLabel}
        latencyClass={latencyClass}
        providerCount={data.providers.length}
        unhealthyCount={unhealthyCount}
        licenseWarning={data.licenseWarning}
        universeCoverage={data.universeCoverageLabel}
        providers={data.providers}
        refreshError={refreshError}
        items={attention}
        onSelectSymbol={selectSymbol}
      />

      <div className="grid min-w-0 gap-3 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-7">
          <BookImpactStrip
            key="book-impact"
            book={bookDigest}
            onSelectSymbol={selectSymbol}
          />
        </div>
        <div className="min-w-0 xl:col-span-5">
          <SessionIntelligence
            key="desk-intelligence"
            compact
            onSelectSymbol={selectSymbol}
          />
        </div>
      </div>

      {stale && latencyClass !== "unavailable" ? (
        <StaleBanner asOf={data.asOf} />
      ) : null}

      <MarketChart
        initialSeries={{}}
        initialSymbol={focusSymbol}
        symbol={focusSymbol}
        onSymbolChange={selectSymbol}
        coverageLabel={coverageLabel ?? null}
        asOf={data.asOf}
        mode={chartMode}
        marketSession={data.marketSession}
        defaultOpen={false}
      />

      <DashboardMarketBoard
        quotes={data.tape}
        latencyCoverageLabel={coverageLabel}
        asOf={data.asOf}
        marketSession={data.marketSession}
        symbol={focusSymbol}
        onSelectSymbol={selectSymbol}
        feedCoverage={data.feedCoverage}
        latencyClass={latencyClass}
        breadthSupported={data.breadthSupported}
        breadthExplanation={data.breadthExplanation}
        calendar={data.calendar}
        pulse={pulse}
        loading={pulseLoading}
        factors={factors}
      />

      <div className="grid min-w-0 gap-3 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-5">
          <FocusContextPanel focus={focus} onSelectSymbol={selectSymbol} />
        </div>
        <div className="min-w-0 xl:col-span-7">
          <MaterialMoversPanel
            movers={movers}
            selectedSymbol={focusSymbol}
            onSelectSymbol={selectSymbol}
            latestReport={data.latestReport}
          />
        </div>
      </div>

      <div className="grid min-w-0 gap-3 xl:grid-cols-12">
        <div
          className={cn(
            "min-w-0",
            rotationAside ? "xl:col-span-8" : "xl:col-span-12",
          )}
        >
          <SectorHeatmap
            cells={sectors}
            deskSectors={data.coverage?.deskSectors}
            onSelectSymbol={selectSymbol}
            onSelectSector={(sectorId) => {
              void selectCollection({ type: "sector", id: sectorId });
              document
                .getElementById("watchlist")
                ?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
            selectedSymbol={focusSymbol}
            selectedSectorId={pick?.type === "sector" ? pick.id : undefined}
            tapeChangeByTicker={tapeChangeByTicker}
            spyChange={shared.spyChange}
          />
        </div>
        {rotationAside ? (
          <div className="min-w-0 space-y-3 xl:col-span-4">
            <ThemeTape
              sectors={data.coverage?.deskSectors ?? []}
              selectedSectorId={pick?.type === "sector" ? pick.id : undefined}
              onSelectSymbol={selectSymbol}
              onSelectSector={(sectorId) => {
                void selectCollection({ type: "sector", id: sectorId });
              }}
            />
            <DivergenceNotes notes={divergence} />
          </div>
        ) : null}
      </div>

      <div className="grid min-w-0 gap-3 xl:grid-cols-12">
        <div
          id="watchlist"
          className="min-w-0 scroll-mt-[11.5rem] xl:col-span-8"
        >
          <WatchlistTable
            data={watchlist}
            onSelectSymbol={selectSymbol}
            onSelectCollection={selectCollection}
            selectedCollection={pick}
            inBookTickers={inBookTickers}
            selectedSymbol={focusSymbol}
            explanations={watchlistMoves}
            deskSectors={data.coverage?.deskSectors}
          />
        </div>
        <div className="min-w-0 xl:col-span-4">
          <HeadlineFeed
            headlines={data.headlines}
            events={data.intelligence?.events}
            gaps={data.intelligence?.gaps}
            coverageTickers={data.coverage?.coverageSymbolSet}
            onSelectSymbol={selectSymbol}
          />
        </div>
      </div>

      <div className="grid min-w-0 gap-3 xl:grid-cols-12">
        <div
          id="fedwatch"
          className="min-w-0 scroll-mt-[11.5rem] xl:col-span-4"
        >
          <FedWatchPanel />
        </div>
        <div
          id="earnings-calendar"
          className="min-w-0 scroll-mt-[11.5rem] xl:col-span-4"
        >
          <EarningsCalendar
            onSelectSymbol={selectSymbol}
            coverageTickers={data.coverage?.coverageSymbolSet}
            inBookTickers={inBookTickers}
          />
        </div>
        <div
          id="catalyst-calendar"
          className="min-w-0 scroll-mt-[11.5rem] xl:col-span-4"
        >
          <CatalystCalendar events={data.calendar} />
        </div>
      </div>

      <div aria-hidden="true" className="h-10" />
      <OverviewTicker
        provenance={
          data.latencyClass === "mock"
            ? "Mock"
            : data.latencyClass === "realtime"
              ? "Live"
              : data.latencyClass === "stale" || stale
                ? "Stale"
                : "Tape"
        }
        watchlistRows={watchlist?.rows}
        deskSectors={data.coverage?.deskSectors}
        quotes={data.tape}
        selectedSymbol={focusSymbol}
        onSelectSymbol={selectSymbol}
        onSelectTheme={(sectorId) => {
          void selectCollection({ type: "sector", id: sectorId });
        }}
      />
    </div>
  );
}
