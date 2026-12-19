/** @vitest-environment jsdom */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const replace = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn() }),
  usePathname: () => "/scanner",
  useSearchParams: () => new URLSearchParams("system=momentum&preset=open"),
}));

vi.mock("next/dynamic", () => ({
  default: () => () => null,
}));

import { ScannerWorkspace } from "@/components/scanner/ScannerWorkspace";
import { fixtureScannerSnapshot } from "@/lib/scanner/fixtures";
import { SCANNER_STRATEGIES } from "@/lib/scanner/strategies";
import {
  DEFAULT_ALERT_SETTINGS,
  DEFAULT_SCANNER_FILTERS,
} from "@/lib/scanner/types";
import type { ScannerPreset } from "@/lib/scanner/types";

function payload() {
  const snapshot = fixtureScannerSnapshot(new Date("2026-08-17T14:42:00.000Z"));
  return {
    snapshot,
    user: {
      pins: [],
      mutes: [],
      settings: DEFAULT_ALERT_SETTINGS,
      presets: [] as ScannerPreset[],
    },
    catalog: SCANNER_STRATEGIES.filter(
      (item) => item.system === "momentum",
    ).map((item) => ({
      id: item.id,
      title: item.title,
      shortTitle: item.shortTitle,
      description: item.description,
      kind: item.kind,
      system: item.system,
    })),
    pollSeconds: 20,
  };
}

let currentPayload: ReturnType<typeof payload>;

describe("ScannerWorkspace", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    replace.mockReset();
    currentPayload = payload();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo) => {
        const url = String(input);
        if (url.includes("/api/scanner?")) {
          return new Response(JSON.stringify(currentPayload), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url.includes("/api/scanner/replay")) {
          const snapshot = fixtureScannerSnapshot(
            new Date("2026-08-17T14:30:00.000Z"),
          );
          return new Response(JSON.stringify({ snapshot }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ error: "not mocked" }), {
          status: 404,
        });
      }),
    );
  });

  it("renders a ranked workbench with glance stats, tape, and event detail", async () => {
    render(
      <ScannerWorkspace
        initialSystem="momentum"
        initialTicker="ABCD"
        initialPreset="open"
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Scanner Center" }),
    ).toBeInTheDocument();
    // The heading renders before the initial scanner request resolves.
    expect(await screen.findByText(/mock · not live/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /ross · warrior trading/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /desk intelligence/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Select ABCD" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /ABCD · event detail/i }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(/FDA clearance|Confirmed catalyst/i).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByRole("navigation", { name: "Scanner strategies" }),
    ).toBeInTheDocument();
    const tapeItems = screen.getAllByRole("listitem");
    expect(tapeItems.length).toBeGreaterThan(8);
  });

  it("switches the desk system from the segmented control", async () => {
    render(
      <ScannerWorkspace
        initialSystem="momentum"
        initialTicker="ABCD"
        initialPreset="open"
      />,
    );
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /desk intelligence/i }),
      ).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /desk intelligence/i }));
    await waitFor(() => {
      expect(replace).toHaveBeenCalled();
    });
    const last = replace.mock.calls.at(-1)?.[0] as string;
    expect(last).toMatch(/system=desk/);
  });

  it("restores the saved sort with the rest of a layout", async () => {
    currentPayload.user.presets = [
      {
        id: "preset-last-desc",
        name: "Price leaders",
        system: "momentum",
        isDefault: false,
        layout: {
          sessionPreset: "open",
          strategies: ["ross_hod_break"],
          columns: [],
          filters: DEFAULT_SCANNER_FILTERS,
          sort: { key: "last", dir: "desc" },
        },
      },
    ];

    render(
      <ScannerWorkspace
        initialSystem="momentum"
        initialTicker="ABCD"
        initialPreset="open"
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Price leaders" }),
    );
    const lastHeader = screen.getByRole("button", { name: "Last" });
    expect(lastHeader).toHaveAttribute("aria-pressed", "true");
    expect(lastHeader).toHaveTextContent("↓");
  });

  it("marks historical replay explicitly and offers a live return", async () => {
    render(
      <ScannerWorkspace
        initialSystem="momentum"
        initialTicker="ABCD"
        initialPreset="open"
      />,
    );

    await screen.findByRole("heading", { name: "Scanner Center" });
    fireEvent.change(screen.getByLabelText("Replay timestamp"), {
      target: { value: "2026-08-17T09:30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));

    expect(await screen.findByText("Historical replay")).toBeInTheDocument();
    expect(screen.getByText(/Live polling is paused/)).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Return to live scanner" }),
    );
    await waitFor(() => {
      expect(screen.queryByText("Historical replay")).not.toBeInTheDocument();
    });
  });

  it("does not let an older live request overwrite a replay snapshot", async () => {
    render(
      <ScannerWorkspace
        initialSystem="momentum"
        initialTicker="ABCD"
        initialPreset="open"
      />,
    );
    await screen.findByRole("heading", { name: "Scanner Center" });

    let releaseLive!: (response: Response) => void;
    const pendingLive = new Promise<Response>((resolve) => {
      releaseLive = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo) => {
        const url = String(input);
        if (url.includes("/api/scanner/replay")) {
          const snapshot = fixtureScannerSnapshot(
            new Date("2026-08-17T14:30:00.000Z"),
          );
          return new Response(JSON.stringify({ snapshot }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url.includes("/api/scanner?")) return pendingLive;
        return new Response("{}", {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    fireEvent.change(screen.getByLabelText("Replay timestamp"), {
      target: { value: "2026-08-17T09:30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));

    const pausedCopy = await screen.findByText(/Live polling is paused/);
    const replayStatus = pausedCopy.closest('[role="status"]');
    expect(replayStatus?.querySelector("time")).toHaveAttribute(
      "datetime",
      "2026-08-17T14:30:00.000Z",
    );

    await act(async () => {
      releaseLive(
        new Response(JSON.stringify(currentPayload), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
      await pendingLive;
    });
    expect(replayStatus?.querySelector("time")).toHaveAttribute(
      "datetime",
      "2026-08-17T14:30:00.000Z",
    );
  });

  it("commits only the latest replay request", async () => {
    render(
      <ScannerWorkspace
        initialSystem="momentum"
        initialTicker="ABCD"
        initialPreset="open"
      />,
    );
    await screen.findByRole("heading", { name: "Scanner Center" });

    let releaseFirst!: (response: Response) => void;
    let releaseSecond!: (response: Response) => void;
    const firstReplay = new Promise<Response>((resolve) => {
      releaseFirst = resolve;
    });
    const secondReplay = new Promise<Response>((resolve) => {
      releaseSecond = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo) => {
        const url = String(input);
        if (url.includes("at=2026-08-17T09%3A30")) return firstReplay;
        if (url.includes("at=2026-08-17T09%3A31")) return secondReplay;
        return new Response(JSON.stringify(currentPayload), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );

    const input = screen.getByLabelText("Replay timestamp");
    fireEvent.change(input, { target: { value: "2026-08-17T09:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));
    fireEvent.change(input, { target: { value: "2026-08-17T09:31" } });
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));

    await act(async () => {
      releaseSecond(
        new Response(
          JSON.stringify({
            snapshot: fixtureScannerSnapshot(
              new Date("2026-08-17T14:31:00.000Z"),
            ),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
      await secondReplay;
    });

    const pausedCopy = await screen.findByText(/Live polling is paused/);
    const replayStatus = pausedCopy.closest('[role="status"]');
    expect(replayStatus?.querySelector("time")).toHaveAttribute(
      "datetime",
      "2026-08-17T14:31:00.000Z",
    );

    await act(async () => {
      releaseFirst(
        new Response(
          JSON.stringify({
            snapshot: fixtureScannerSnapshot(
              new Date("2026-08-17T14:30:00.000Z"),
            ),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
      await firstReplay;
    });
    expect(replayStatus?.querySelector("time")).toHaveAttribute(
      "datetime",
      "2026-08-17T14:31:00.000Z",
    );
  });
});
