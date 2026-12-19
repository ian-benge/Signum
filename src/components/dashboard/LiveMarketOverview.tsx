"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BookImpactStrip } from "@/components/dashboard/BookImpactStrip";
import { CatalystCalendar } from "@/components/dashboard/CatalystCalendar";
import { MarketRotation } from "@/components/dashboard/MarketRotation";
import { EarningsCalendar } from "@/components/dashboard/EarningsCalendar";
import { DashboardEarningsProvider } from "@/components/dashboard/DashboardEarningsProvider";
import { FedWatchPanel } from "@/components/dashboard/FedWatchPanel";
import { HeadlineFeed } from "@/components/dashboard/HeadlineFeed";
import { MaterialMoversPanel } from "@/components/dashboard/MaterialMoversPanel";
import { DashboardCharts } from "@/components/dashboard/chart/DashboardCharts";
import { previewQuote } from "@/components/dashboard/chart/preview-quote";
import { OverviewTicker } from "@/components/dashboard/OverviewTicker";
import { OverviewStatusChrome } from "@/components/dashboard/OverviewStatusChrome";
import { SectorHeatmap } from "@/components/dashboard/SectorHeatmap";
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
import type { DashboardSectorHeatmap } from "@/lib/dashboard/sector-heatmap-load";
import type { HeatmapDiscoveryModels } from "@/lib/dashboard/sector-discovery";
import { quoteChangePercent } from "@/lib/domain/market-math";
import { positionUnderlying } from "@/lib/positions/option-symbol";
import type { DashboardSnapshot } from "@/lib/fixtures/dashboard";
import { buildAttentionItems } from "@/lib/market-data/overview-attention";
import {
  buildSectorHeatmap,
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

const LIVE_POLL_MS = 15_000;
const BOOK_POLL_MS = 30_000;
const SECTOR_POLL_MS = 60_000;

export function LiveMarketOverview({
  initial,
  initialBookImpact,
  selectedSymbol,
  openChart,
  selectedListId,
  selectedSectorId,
  children,
  live,
  discoveryModels,
  deskResearch,
  pulseLoading = false,
  emptyPreview = false,
  chartMode,
}: {
  initial: DashboardSnapshot;
  initialBookImpact?: DashboardBookImpact;
  selectedSymbol: string;
  openChart?: boolean;
  selectedListId?: string;
  selectedSectorId?: string;
  children?: ReactNode;
  live: boolean;
  discoveryModels?: HeatmapDiscoveryModels;
  deskResearch?: "admin" | "read";
  pulseLoading?: boolean;
  emptyPreview?: boolean;
  chartMode: "mock" | "provider" | "unavailable";
}) {
  const [data, setData] = useState(initial);
  const [book, setBook] = useState<DashboardBookImpact>(
    () => initialBookImpact ?? emptyBookImpact(null),
  );
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [sectorCoverage, setSectorCoverage] = useState<DashboardSectorHeatmap | null>(null);
  const [sectorError, setSectorError] = useState(false);
  const [coverageRevision, setCoverageRevision] = useState(0);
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

  useEffect(() => {
    if (emptyPreview || (!live && chartMode !== "mock")) return;
    return pollWhileVisible(async (signal) => {
      try {
        const response = await fetch("/api/dashboard/sectors", {
          cache: "no-store",
          signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
        });
        if (!response.ok) throw new Error("Sector quotes unavailable");
        const coverage = (await response.json()) as DashboardSectorHeatmap;
        if (!signal.aborted) {
          setSectorCoverage(coverage);
          setSectorError(false);
        }
      } catch {
        if (!signal.aborted) setSectorError(true);
      }
    }, SECTOR_POLL_MS);
  }, [live, chartMode, coverageRevision, emptyPreview]);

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
  // The market snapshot can come from a shared or older coverage feed.
  // Use the same owner and accounts as Book impact for personal badges.
  const inBookTickers = useMemo(
    () =>
      bookDigest.ownerLocked || bookDigest.persistence === "unavailable"
        ? []
        : [...new Set(bookDigest.openTickers.map(positionUnderlying))],
    [bookDigest],
  );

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

  const stale = data.stale || Boolean(refreshError);
  const latencyClass = stale && data.latencyClass !== "unavailable" ? "stale" : data.latencyClass;
  const coverageLabel = refreshError ? "Last snapshot · stale" : data.latencyCoverageLabel;

  const tapeChangeByTicker = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const quote of data.tape) {
      map.set(quote.ticker.toUpperCase(), quoteChangePercent(quote));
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
  const sectorHeatmap = useMemo(() => {
    const cells = new Map((sectorCoverage?.cells ?? []).map((cell) => [cell.key, cell]));
    for (const cell of buildSectorHeatmap(data.tape)) {
      if (cell.changePercent != null || !cells.has(cell.key)) cells.set(cell.key, cell);
    }
    const deskSectors = new Map((sectorCoverage?.deskSectors ?? []).map((row) => [row.id, row]));
    for (const row of data.coverage?.deskSectors ?? []) {
      const supplement = deskSectors.get(row.id);
      if (supplement && supplement.symbolCount > row.symbolCount) continue;
      // Older snapshots counted a benchmark fallback as one quoted member.
      if (row.returnCount == null && row.quotedCount <= 1 &&
        supplement?.returnBasis === "benchmark" && row.avg1dPercent === supplement.avg1dPercent) continue;
      if (!supplement || supplement.avg1dPercent == null || (
        row.avg1dPercent != null &&
        (row.returnCount ?? row.quotedCount) >= (supplement.returnCount ?? supplement.quotedCount)
      )) deskSectors.set(row.id, { ...row, members: supplement?.members ?? row.members });
    }
    return { cells: [...cells.values()], deskSectors: [...deskSectors.values()] };
  }, [data.coverage?.deskSectors, data.tape, sectorCoverage]);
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
      watchlist?.rows,
    ],
  );
  const dailyMovers = emptyPreview
    ? { gainers: [], losers: [], total: 0, priced: 0 }
    : sectorCoverage?.movers;

  return (
    <DashboardEarningsProvider>
    <DashboardCharts
      initialChart={openChart ? selectedSymbol : undefined}
      mode={chartMode}
      asOf={data.asOf}
      coverageLabel={coverageLabel ?? null}
      marketSession={data.marketSession}
      quoteForPreview={(symbol) => previewQuote(
        symbol,
        watchlist?.rows ?? [],
        data.tape,
        dailyMovers ? [...dailyMovers.gainers, ...dailyMovers.losers] : [],
        movers,
      )}
    >
      <OverviewStatusChrome
        session={data.marketSession}
        asOf={data.asOf}
        coverageLabel={latencyClass === "stale" ? "Stale" : coverageLabel}
        latencyClass={latencyClass}
        licenseWarning={data.licenseWarning}
        refreshError={refreshError}
        items={attention}
        onSelectSymbol={selectSymbol}
      >
        {children}
      </OverviewStatusChrome>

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
            book={bookDigest}
            tape={data.tape}
            asOf={data.asOf}
            stale={stale}
            researchAccess={deskResearch}
            events={data.intelligence?.events}
            live={live}
            onSelectSymbol={selectSymbol}
          />
        </div>
      </div>

      {stale && latencyClass !== "unavailable" ? (
        <StaleBanner asOf={data.asOf} />
      ) : null}

      <DashboardMarketBoard
        quotes={data.tape}
        latencyCoverageLabel={coverageLabel}
        asOf={data.asOf}
        marketSession={data.marketSession}
        book={bookDigest}
        feedCoverage={data.feedCoverage}
        latencyClass={latencyClass}
        breadthSupported={data.breadthSupported}
        breadthExplanation={data.breadthExplanation}
        calendar={data.calendar}
        pulse={pulse}
        loading={pulseLoading}
      />

      <MaterialMoversPanel
        movers={dailyMovers}
        unavailable={sectorError || (!live && chartMode !== "mock")}
        selectedSymbol={focusSymbol}
        onSelectSymbol={selectSymbol}
      />

      <div className="grid min-w-0 gap-3 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-7">
          <SectorHeatmap
            discovery={
              live && discoveryModels
                ? { models: discoveryModels, onSaved: () => setCoverageRevision(value => value + 1) }
                : undefined
            }
            cells={sectorHeatmap.cells}
            deskSectors={sectorHeatmap.deskSectors}
            supplemental={sectorCoverage?.supplemental}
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
          />
        </div>
          <div id="market-rotation" className="min-w-0 scroll-mt-[11.5rem] xl:col-span-5">
            <MarketRotation
              cells={sectorHeatmap.cells}
              themes={sectorHeatmap.deskSectors}
              spyDay={tapeChangeByTicker.get("SPY") ?? null}
              asOf={data.asOf}
              live={live}
              demo={chartMode === "mock"}
              selectedSectorId={pick?.type === "sector" ? pick.id : undefined}
              onSelectSymbol={selectSymbol}
              onSelectSector={(sectorId) => {
                void selectCollection({ type: "sector", id: sectorId });
              }}
            />
          </div>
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
          latencyClass === "mock"
            ? "Mock"
            : stale
              ? "Stale"
              : latencyClass === "realtime" ? "Live" : "Tape"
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
    </DashboardCharts>
    </DashboardEarningsProvider>
  );
}
