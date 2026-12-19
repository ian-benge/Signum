"use client";

import Link from "next/link";
import { Panel } from "@/components/ui/Panel";
import { SectorDiscovery } from "./SectorDiscovery";
import type { HeatmapDiscoveryModels } from "@/lib/dashboard/sector-discovery";
import { BasketTitle } from "./BasketTitle";
import type { HeatmapCell } from "@/lib/market-data/overview-analytics";
import { cn } from "@/lib/utils/cn";
import { formatSignedPercent, marketToneClass } from "@/lib/utils/format";
import type { DashboardCoverageDigest } from "@/lib/watchlists/dashboard-digest";
import { KIND_LABELS, type SectorKind } from "@/lib/watchlists/taxonomy";

function cellFill(change: number | null) {
  if (change == null || change === 0) return "bg-[var(--ib-surface-2)]";
  const intensity = Math.min(Math.abs(change) / 1.5, 1);
  if (change > 0) {
    return intensity > 0.66
      ? "bg-[color-mix(in_oklab,var(--market-positive)_34%,var(--ib-surface-2))]"
      : intensity > 0.33
        ? "bg-[color-mix(in_oklab,var(--market-positive)_20%,var(--ib-surface-2))]"
        : "bg-[color-mix(in_oklab,var(--market-positive)_10%,var(--ib-surface-2))]";
  }
  return intensity > 0.66
    ? "bg-[color-mix(in_oklab,var(--market-negative)_34%,var(--ib-surface-2))]"
    : intensity > 0.33
      ? "bg-[color-mix(in_oklab,var(--market-negative)_20%,var(--ib-surface-2))]"
      : "bg-[color-mix(in_oklab,var(--market-negative)_10%,var(--ib-surface-2))]";
}

type FirmSector = DashboardCoverageDigest["deskSectors"][number];

function isOfficialSector(kind: SectorKind) {
  return kind === "sector" || kind === "industry";
}

function focusTicker(sector: FirmSector) {
  return sector.displayTicker ?? sector.benchmarkSymbol ?? sector.leaders[0] ?? null;
}

/** Map a sector-ETF ticker (XLK, SMH, …) onto the shared basket it represents. */
export function deskSectorForHeatmapTicker(
  sectors: readonly FirmSector[],
  ticker: string,
): FirmSector | undefined {
  const key = ticker.trim().toUpperCase();
  if (!key) return undefined;
  const matches = sectors.filter((sector) => {
    return (
      sector.benchmarkSymbol?.toUpperCase() === key ||
      sector.displayTicker?.toUpperCase() === key
    );
  });
  if (!matches.length) return undefined;
  return [...matches].sort((a, b) => {
    const aOfficial = isOfficialSector(a.kind) ? 0 : 1;
    const bOfficial = isOfficialSector(b.kind) ? 0 : 1;
    if (aOfficial !== bOfficial) return aOfficial - bOfficial;
    if (b.symbolCount !== a.symbolCount) return b.symbolCount - a.symbolCount;
    return a.name.localeCompare(b.name);
  })[0];
}

export function heatmapDisplayChange(
  sector: FirmSector,
  tapeChangeByTicker?: ReadonlyMap<string, number | null>,
): number | null {
  if (sector.avg1dPercent != null) return sector.avg1dPercent;
  const ticker = sector.benchmarkSymbol?.toUpperCase();
  if (!ticker || !tapeChangeByTicker) return null;
  return tapeChangeByTicker.get(ticker) ?? null;
}

export function sortDeskSectorsByGain(
  rows: FirmSector[],
  tapeChangeByTicker?: ReadonlyMap<string, number | null>,
): FirmSector[] {
  return [...rows].sort((a, b) => {
    const aChange = heatmapDisplayChange(a, tapeChangeByTicker);
    const bChange = heatmapDisplayChange(b, tapeChangeByTicker);
    if (aChange == null && bChange == null) return a.name.localeCompare(b.name);
    if (aChange == null) return 1;
    if (bChange == null) return -1;
    if (bChange !== aChange) return bChange - aChange;
    return a.name.localeCompare(b.name);
  });
}

export function partitionDeskHeatmap(rows: FirmSector[]): {
  sectors: FirmSector[];
  themes: FirmSector[];
} {
  const sectors: FirmSector[] = [];
  const themes: FirmSector[] = [];
  for (const row of rows) {
    if (isOfficialSector(row.kind)) sectors.push(row);
    else themes.push(row);
  }
  return { sectors, themes };
}

function sectorHref(sector: FirmSector) {
  const ticker = focusTicker(sector);
  const params = new URLSearchParams({ sectorId: sector.id });
  if (ticker) params.set("ticker", ticker);
  return `/watchlists?${params.toString()}`;
}

function HeatmapTile({
  top,
  ticker,
  detailTicker,
  change,
  label,
  members,
  detail,
  selected = false,
  onSelect,
  href,
  ariaLabel,
  title,
}: {
  top: string;
  ticker?: string;
  detailTicker?: string;
  change: number | null;
  label: string;
  members?: FirmSector["members"];
  detail?: string;
  selected?: boolean;
  onSelect?: () => void;
  href?: string;
  ariaLabel: string;
  title?: string;
}) {
  const className = cn(
    "flex h-full min-h-16 w-full flex-col justify-between rounded-[4px] border px-1.5 py-1.5 text-left transition-colors hover:border-[var(--ib-border-control)]",
    cellFill(change),
    selected
      ? "border-[var(--ib-maroon-500)] ring-1 ring-[var(--ib-maroon-500)]"
      : "border-[var(--ib-border-subtle)]",
  );
  const body = (
    <>
      <span className="line-clamp-2 text-[10px] font-medium leading-tight text-[var(--ib-text-primary)]">
        <BasketTitle name={label} members={members} />
      </span>
      <span className="mt-1 flex items-baseline justify-between gap-1">
        <span data-chart-symbol={ticker} className="truncate font-mono text-[9px] uppercase tracking-[0.08em] text-[var(--ib-text-muted)]">
          {top}
        </span>
        <span
          className={cn(
            "shrink-0 font-mono text-[11px] font-semibold tabular-nums",
            marketToneClass(change),
          )}
        >
          {formatSignedPercent(change)}
        </span>
      </span>
      {detail ? <span data-chart-symbol={detailTicker} className="mt-0.5 text-[9px] text-[var(--ib-text-muted)]">{detail}</span> : null}
    </>
  );
  if (href && !onSelect) {
    return (
      <Link href={href} data-chart-symbol={members?.length ? undefined : ticker} aria-label={ariaLabel} title={members?.length ? undefined : title} className={className}>
        {body}
      </Link>
    );
  }
  return (
    <button
      type="button"
      onClick={onSelect}
      data-chart-symbol={members?.length ? undefined : ticker}
      aria-pressed={selected}
      aria-label={ariaLabel}
      title={members?.length ? undefined : title}
      className={className}
    >
      {body}
    </button>
  );
}

export function SectorHeatmap({
  cells,
  deskSectors = [],
  onSelectSymbol,
  onSelectSector,
  selectedSymbol,
  selectedSectorId,
  tapeChangeByTicker,
  supplemental = false,
  discovery,
}: {
  cells: HeatmapCell[];
  deskSectors?: FirmSector[];
  onSelectSymbol?: (ticker: string) => void;
  onSelectSector?: (sectorId: string) => void;
  selectedSymbol?: string;
  selectedSectorId?: string;
  tapeChangeByTicker?: ReadonlyMap<string, number | null>;
  supplemental?: boolean;
  discovery?: { models: HeatmapDiscoveryModels; onSaved: () => void };
}) {
  function selectDeskSector(sector: FirmSector) {
    onSelectSector?.(sector.id);
    const ticker = focusTicker(sector);
    if (ticker) onSelectSymbol?.(ticker);
  }
  const partitioned = partitionDeskHeatmap(deskSectors);
  const sharedSections = [
    {
      key: "sectors",
      title: "Sectors",
      rows: sortDeskSectorsByGain(partitioned.sectors, tapeChangeByTicker),
    },
    {
      key: "themes",
      title: "Themes",
      rows: sortDeskSectorsByGain(partitioned.themes, tapeChangeByTicker),
    },
  ].filter((section) => section.rows.length);
  const sortedCells = [...cells].sort((a, b) => {
    if (a.changePercent == null && b.changePercent == null) {
      return a.label.localeCompare(b.label);
    }
    if (a.changePercent == null) return 1;
    if (b.changePercent == null) return -1;
    return b.changePercent - a.changePercent;
  });

  return (
    <Panel
      id="sector-heatmap"
      title="Sector heatmap"
      actions={discovery && <SectorDiscovery {...discovery} groups={deskSectors} />}
      description="1D price change, highest first in each group."
      className="scroll-mt-[11.5rem]"
      bodyClassName="space-y-3 p-2 sm:p-3"
    >
      <section aria-labelledby="market-etfs-title" className="space-y-1.5">
        <h3 id="market-etfs-title" className="text-xs font-semibold">Market ETFs</h3>
        {sortedCells.length ? (
          <ul aria-label="Market ETFs heatmap" className="grid grid-cols-2 gap-1 min-[360px]:grid-cols-3 sm:grid-cols-4 xl:grid-cols-6">
            {sortedCells.map((cell) => {
              const mapped = deskSectorForHeatmapTicker(deskSectors, cell.key);
              return (
                <li key={cell.key}>
                  <HeatmapTile
                    top={cell.key}
                    ticker={cell.key}
                    change={cell.changePercent}
                    label={cell.label}
                    members={mapped?.members}
                    detail={cell.changePercent == null ? "No 1D quote" : undefined}
                    selected={mapped ? selectedSectorId === mapped.id : selectedSymbol === cell.key}
                    onSelect={() => {
                      if (mapped && onSelectSector) selectDeskSector(mapped);
                      else onSelectSymbol?.(cell.key);
                    }}
                    ariaLabel={mapped && onSelectSector ? `Show ${mapped.name} in watchlist` : `Select ${cell.key}`}
                  />
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="py-3 text-xs text-[var(--ib-text-muted)]">No sector ETF quotes available.</p>
        )}
      </section>

      <section aria-labelledby="individual-sectors-title" className="space-y-2 border-t border-[var(--ib-border-subtle)] pt-3">
        <h3 id="individual-sectors-title" className="text-xs font-semibold">Individual sectors</h3>
        {sharedSections.length ? (
          <div className="space-y-3">
            {sharedSections.map((section) => (
              <section key={section.key} className="space-y-1">
                <h4 className="px-0.5 font-mono text-[9px] uppercase tracking-[0.08em] text-[var(--ib-text-muted)]">
                  {section.title}
                </h4>
                <ul
                  aria-label={`${section.title} heatmap`}
                  className="grid grid-cols-2 gap-1 min-[360px]:grid-cols-3 sm:grid-cols-4 xl:grid-cols-6"
                >
                  {section.rows.map((sector) => {
                    const ticker = focusTicker(sector);
                    const leader =
                      sector.leaders[0] ?? ticker ?? KIND_LABELS[sector.kind];
                    const selected = selectedSectorId === sector.id;
                    const change = heatmapDisplayChange(sector, tapeChangeByTicker);
                    const usesBenchmark = sector.returnBasis === "benchmark" || (
                      sector.avg1dPercent == null && change != null
                    );
                    const reported = sector.returnCount;
                    const detail = change == null ? "No 1D quote"
                      : usesBenchmark ? `${sector.benchmarkSymbol ?? ticker ?? ""} benchmark`
                        : reported != null && reported < sector.symbolCount ? `${reported}/${sector.symbolCount} with 1D quotes` : undefined;
                    const title = [
                      sector.name,
                      KIND_LABELS[sector.kind],
                      change != null ? `${formatSignedPercent(change)} 1D` : "No 1D quote for members or benchmark",
                      sector.vsSpy1dPercent != null ? `vs SPY ${sector.vsSpy1dPercent.toFixed(2)} pp` : null,
                      detail,
                      `${sector.quotedCount}/${sector.symbolCount} quoted`,
                      sector.unusualCount ? `${sector.unusualCount} unusual` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    const canSelectOnDashboard = Boolean(onSelectSector);
                    return (
                      <li key={sector.id}>
                        <HeatmapTile
                          top={leader}
                          ticker={sector.leaders[0] ?? ticker ?? undefined}
                          detailTicker={usesBenchmark ? sector.benchmarkSymbol ?? ticker ?? undefined : undefined}
                          change={change}
                          label={sector.name}
                          members={sector.members}
                          detail={detail}
                          selected={selected}
                          onSelect={
                            canSelectOnDashboard
                              ? () => selectDeskSector(sector)
                              : ticker && onSelectSymbol
                                ? () => onSelectSymbol(ticker)
                                : undefined
                          }
                          href={
                            canSelectOnDashboard || (ticker && onSelectSymbol)
                              ? undefined
                              : sectorHref(sector)
                          }
                          ariaLabel={
                            canSelectOnDashboard
                              ? `Show ${sector.name} in watchlist`
                              : ticker
                                ? `Select ${ticker}`
                                : `Open ${sector.name} in Watchlists`
                          }
                          title={title}
                        />
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <p className="px-1 py-6 text-center text-[12px] text-[var(--ib-text-muted)]">
            No individual sectors. {" "}
            <Link
              href="/watchlists"
              className="text-[var(--ib-maroon-300)] hover:underline"
            >
              manage in Watchlists
            </Link>
            .
          </p>
        )}
      </section>
      {supplemental ? (
        <p className="text-[10px] text-[var(--ib-text-muted)]">Includes supplemental quotes from Yahoo Finance, which may be delayed.</p>
      ) : null}
    </Panel>
  );
}
