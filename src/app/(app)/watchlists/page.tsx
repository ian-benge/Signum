import { WatchlistsWorkspace } from "@/components/watchlists/WatchlistsWorkspace";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatePanel } from "@/components/ui/StatePanel";
import { requirePermission } from "@/lib/auth/authorize";
import { buildCoverageSnapshot } from "@/lib/watchlists/service";
import { localLiveEnabled } from "@/lib/dev/live-data";
import { liveSnapshot } from "@/lib/dev/live-snapshot";
import type {
  CoverageSelection,
  CoverageSnapshot,
} from "@/lib/watchlists/types";

export const metadata = {
  title: "Watchlists & Sectors",
};

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function normalizedTicker(raw: string | undefined) {
  const ticker = raw?.trim().toUpperCase();
  return ticker && /^[A-Z0-9.-]{1,16}$/.test(ticker) ? ticker : null;
}

function selectionContainingTicker(
  snapshot: CoverageSnapshot,
  ticker: string,
): CoverageSelection | null {
  if (snapshot.rows.some((row) => row.ticker === ticker)) {
    return snapshot.selection;
  }
  const list = snapshot.watchlists.find(
    (row) => !row.archivedAt && row.symbols.includes(ticker),
  );
  if (list) return { type: "watchlist", id: list.id };
  const sector = snapshot.sectors.find(
    (row) => !row.archivedAt && row.symbols.includes(ticker),
  );
  return sector ? { type: "sector", id: sector.id } : null;
}

export default async function WatchlistsPage({
  searchParams,
}: {
  searchParams: Promise<{
    listId?: string;
    sectorId?: string;
    ticker?: string;
  }>;
}) {
  const user = await requirePermission("viewDashboard");
  const params = await searchParams;
  const ticker = normalizedTicker(params.ticker);
  const selection: CoverageSelection | null = params.sectorId
    ? { type: "sector", id: params.sectorId }
    : params.listId
      ? { type: "watchlist", id: params.listId }
      : null;
  let snapshot: CoverageSnapshot | null = null;
  function loadCoverage(pick: CoverageSelection | null) {
    return localLiveEnabled()
      ? liveSnapshot<CoverageSnapshot>("/api/watchlists", {
          listId: pick?.type === "watchlist" ? pick.id : undefined,
          sectorId: pick?.type === "sector" ? pick.id : undefined,
        })
      : buildCoverageSnapshot({ user, selection: pick });
  }
  try {
    snapshot = await loadCoverage(selection);
    if (ticker && !selection) {
      const tickerSelection = selectionContainingTicker(snapshot, ticker);
      if (
        tickerSelection &&
        (tickerSelection.type !== snapshot.selection?.type ||
          tickerSelection.id !== snapshot.selection?.id)
      ) {
        snapshot = await loadCoverage(tickerSelection);
      }
    }
  } catch {
    snapshot = null;
  }

  if (!snapshot) {
    return (
      <div className="min-w-0 space-y-4">
        <PageHeader
          eyebrow="Coverage"
          title="Watchlists & Sectors"
          description="Persistent shared and personal coverage with sector comparison and tape context."
        />
        <StatePanel
          kind="unavailable"
          title="Coverage workspace unavailable"
          description="The coverage service could not be loaded for this session. Shared and personal watchlists were not changed."
        />
      </div>
    );
  }

  return <WatchlistsWorkspace initial={snapshot} initialTicker={ticker} />;
}
