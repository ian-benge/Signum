/** @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SectorHeatmap,
  deskSectorForHeatmapTicker,
  partitionDeskHeatmap,
  sortDeskSectorsByGain,
} from "@/components/dashboard/SectorHeatmap";
import type { DashboardCoverageDigest } from "@/lib/watchlists/dashboard-digest";

type FirmSector = DashboardCoverageDigest["deskSectors"][number];

afterEach(() => {
  cleanup();
});

function sector(
  overrides: Partial<FirmSector> & Pick<FirmSector, "id" | "name" | "kind">,
): FirmSector {
  return {
    navGroup: "tactical",
    vsSpy1dPercent: null,
    avg1dPercent: null,
    breadth: null,
    unusualCount: 0,
    leaders: [],
    benchmarkSymbol: null,
    displayTicker: null,
    symbolCount: 1,
    quotedCount: 0,
    ...overrides,
  };
}

describe("sector heatmap", () => {
  it("shows the full basket on the title while preserving ticker chart targets", () => {
    render(<SectorHeatmap cells={[]} deskSectors={[sector({
      id: "photonics", name: "Photonics", kind: "theme", leaders: ["FIBR"], symbolCount: 2,
      members:[{ticker:"FIBR",name:"Fiber Ltd"},{ticker:"OPT",name:"Optics Inc"}],
    })]}/>);
    const name=screen.getByText("Photonics");
    fireEvent.mouseEnter(name);
    expect(screen.getByRole("tooltip").textContent).toContain("Optics Inc");
    expect(name.closest("[data-chart-symbol]")).toBeNull();
    expect(screen.getByText("FIBR",{selector:"[data-chart-symbol]"})).toBeTruthy();
    fireEvent.keyDown(window,{key:"Escape"});
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("splits official sectors from themes and sorts by actual 1D change", () => {
    const rows = [
      sector({
        id: "sec-soft",
        name: "Software",
        kind: "sector",
        avg1dPercent: 1.2,
        displayTicker: "XLK",
      }),
      sector({
        id: "thm-q",
        name: "Quantum",
        kind: "theme",
        avg1dPercent: 6.1,
        displayTicker: "LAES",
      }),
      sector({
        id: "sec-energy",
        name: "Energy",
        kind: "sector",
        avg1dPercent: 4.4,
        displayTicker: "XLE",
      }),
      sector({
        id: "thm-blank",
        name: "Blank theme",
        kind: "theme",
        displayTicker: "URA",
      }),
    ];
    const split = partitionDeskHeatmap(rows);
    expect(sortDeskSectorsByGain(split.sectors).map((row) => row.name)).toEqual([
      "Energy",
      "Software",
    ]);
    expect(sortDeskSectorsByGain(split.themes).map((row) => row.name)).toEqual([
      "Quantum",
      "Blank theme",
    ]);
  });

  it("renders Market ETFs above Individual sectors with no mode switch", () => {
    render(
      <SectorHeatmap
        cells={[{ key: "XLK", label: "Technology ETF", changePercent: 0, available: true }]}
        deskSectors={[
          sector({
            id: "sec-energy",
            name: "Energy",
            kind: "sector",
            avg1dPercent: 1.1,
            displayTicker: "XLE",
          }),
          sector({
            id: "thm-q",
            name: "Quantum Computing",
            kind: "theme",
            avg1dPercent: 6.1,
            displayTicker: "LAES",
          }),
          sector({
            id: "sec-tech",
            name: "Semiconductors",
            kind: "sector",
            avg1dPercent: 4.2,
            displayTicker: "SMH",
          }),
        ]}
      />,
    );
    const etfs = screen.getByRole("region", { name: "Market ETFs" });
    const individual = screen.getByRole("region", { name: "Individual sectors" });
    expect(etfs.compareDocumentPosition(individual) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(etfs).getByText("0.00%")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Sectors" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Themes" })).toBeTruthy();
    const sectorTiles = screen.getByRole("list", { name: "Sectors heatmap" });
    expect(sectorTiles.textContent).toMatch(/Semiconductors.*Energy|SMH.*XLE/);
    expect(sectorTiles.textContent?.indexOf("SMH")).toBeLessThan(
      sectorTiles.textContent?.indexOf("XLE") ?? 0,
    );
  });

  it("prefers an official sector when several baskets share a benchmark", () => {
    const rows = [
      sector({
        id: "thm-optics",
        name: "Photonics",
        kind: "theme",
        benchmarkSymbol: "SMH",
        displayTicker: "SMH",
        symbolCount: 8,
      }),
      sector({
        id: "sec-chips",
        name: "Semiconductors",
        kind: "industry",
        benchmarkSymbol: "SMH",
        displayTicker: "SMH",
        symbolCount: 4,
      }),
    ];
    expect(deskSectorForHeatmapTicker(rows, "smh")?.id).toBe("sec-chips");
  });

  it("loads the shared basket into the watchlist when a sector tile is clicked", () => {
    const onSelectSector = vi.fn();
    const onSelectSymbol = vi.fn();
    render(
      <SectorHeatmap
        cells={[]}
        selectedSectorId="sec-tech"
        onSelectSector={onSelectSector}
        onSelectSymbol={onSelectSymbol}
        deskSectors={[
          sector({
            id: "sec-tech",
            name: "Semiconductors",
            kind: "industry",
            vsSpy1dPercent: 4.2,
            displayTicker: "SMH",
            benchmarkSymbol: "SMH",
          }),
        ]}
      />,
    );
    const tile = screen.getByRole("button", {
      name: "Show Semiconductors in watchlist",
    });
    expect(tile.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(tile);
    expect(onSelectSector).toHaveBeenCalledWith("sec-tech");
    expect(onSelectSymbol).toHaveBeenCalledWith("SMH");
  });

  it("maps a market ETF tile onto the matching shared sector", () => {
    const onSelectSector = vi.fn();
    const onSelectSymbol = vi.fn();
    render(
      <SectorHeatmap
        cells={[
          {
            key: "SMH",
            label: "VanEck Semiconductor ETF",
            changePercent: 1.4,
            available: true,
          },
        ]}
        onSelectSector={onSelectSector}
        onSelectSymbol={onSelectSymbol}
        deskSectors={[
          sector({
            id: "sec-chips",
            name: "Semiconductors",
            kind: "industry",
            displayTicker: "SMH",
            benchmarkSymbol: "SMH",
          }),
        ]}
      />,
    );
    const etfs = screen.getByRole("region", { name: "Market ETFs" });
    fireEvent.click(within(etfs).getByRole("button", { name: "Show Semiconductors in watchlist" }));
    expect(onSelectSector).toHaveBeenCalledWith("sec-chips");
    expect(onSelectSymbol).toHaveBeenCalledWith("SMH");
    expect(screen.getByRole("region", { name: "Individual sectors" })).toBeTruthy();
  });

  it("labels benchmark fallbacks and never turns an unavailable move into zero", () => {
    render(<SectorHeatmap cells={[]} deskSectors={[
      sector({ id: "energy", name: "Energy", kind: "sector", avg1dPercent: -1.2, benchmarkSymbol: "XLE", returnBasis: "benchmark" }),
      sector({ id: "unpriced", name: "Unpriced", kind: "sector" }),
    ]} />);
    expect(screen.getByText("XLE benchmark")).toBeTruthy();
    expect(screen.getByText("No 1D quote")).toBeTruthy();
  });
});
