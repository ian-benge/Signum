/** @vitest-environment jsdom */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrokerageConnect } from "./BrokerageConnect";
import { emptyPositionsSnapshot } from "@/lib/positions/assemble";
import type { BrokerageSnapshot } from "@/lib/brokerage/types";

const id = "a0000000-0000-4000-8000-000000000001";
const linked: BrokerageSnapshot = {
  configured: true,
  connectable: true,
  connections: [
    {
      id,
      brokerageName: "Charles Schwab",
      brokerageSlug: "SCHWAB",
      status: "connected",
      lastSyncAt: null,
      lastSyncError: null,
      accounts: [
        {
          id: "a",
          name: "Day Trading",
          numberMasked: "…1234",
          bookId: "day",
          lastSyncAt: null,
        },
        {
          id: "b",
          name: "IRA",
          numberMasked: "…5678",
          bookId: "ira",
          lastSyncAt: null,
        },
      ],
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("brokerage management from Positions", () => {
  beforeEach(() => {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = true;
      },
    });
    Object.defineProperty(HTMLDialogElement.prototype, "close", {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = false;
      },
    });
  });

  it("confirms the accounts being disconnected, then links and syncs again", async () => {
    const disconnected = { ...linked, connections: [] };
    const unlinkSnapshot = emptyPositionsSnapshot(null, {
      brokerage: disconnected,
    });
    const syncSnapshot = emptyPositionsSnapshot(null, { brokerage: linked });
    const request = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ snapshot: unlinkSnapshot }))
      .mockResolvedValueOnce(
        Response.json({ redirectUri: "https://app.snaptrade.com/" }),
      )
      .mockResolvedValueOnce(Response.json({ snapshot: syncSnapshot }));
    vi.stubGlobal("fetch", request);
    const onSnapshot = vi.fn();
    const onFeedback = vi.fn();
    const props = {
      canManage: true,
      busy: false,
      autoSync: false,
      bookId: "day",
      onSnapshot,
      onFeedback,
    };
    const view = render(<BrokerageConnect {...props} brokerage={linked} />);

    fireEvent.click(screen.getByRole("button", { name: "Manage brokerage" }));
    const manage = within(
      screen.getByRole("dialog", { name: "Brokerage accounts" }),
    );
    expect(manage.getByText(/Day Trading …1234, IRA …5678/)).toBeTruthy();
    fireEvent.click(manage.getByRole("button", { name: /^Disconnect$/ }));
    expect(request).not.toHaveBeenCalled();
    expect(manage.getByText(/all accounts listed above/)).toBeTruthy();
    fireEvent.click(manage.getByRole("button", { name: "Confirm disconnect" }));
    await waitFor(() =>
      expect(onSnapshot).toHaveBeenCalledWith(unlinkSnapshot),
    );
    expect(request).toHaveBeenNthCalledWith(
      1,
      `/api/brokerage/connections/${id}?book=day`,
      { method: "DELETE" },
    );

    view.rerender(<BrokerageConnect {...props} brokerage={disconnected} />);
    fireEvent.click(screen.getByRole("button", { name: "Link brokerage" }));
    fireEvent.click(screen.getByRole("button", { name: "Charles Schwab" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Sync after connecting" }),
    );
    await waitFor(() =>
      expect(onSnapshot).toHaveBeenLastCalledWith(syncSnapshot),
    );
    expect(request).toHaveBeenNthCalledWith(
      2,
      "/api/brokerage/connect",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ broker: "SCHWAB" }),
      }),
    );
    expect(request).toHaveBeenNthCalledWith(3, "/api/brokerage/sync?book=day", {
      method: "POST",
    });
    expect(
      within(
        screen.getByRole("status", { name: "Brokerage activity" }),
      ).getByText("Sync complete"),
    ).toBeTruthy();
  });

  it("shows live sync activity, then distinguishes waiting on holdings from completion", async () => {
    const first = Promise.withResolvers<Response>();
    const second = Promise.withResolvers<Response>();
    const request = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    vi.stubGlobal("fetch", request);
    render(
      <BrokerageConnect
        brokerage={linked}
        canManage
        busy={false}
        autoSync={false}
        onSnapshot={vi.fn()}
        onFeedback={vi.fn()}
      />,
    );
    const activity = within(
      screen.getByRole("status", { name: "Brokerage activity" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Sync" }));
    expect(
      screen
        .getByRole("button", { name: "Syncing…" })
        .getAttribute("aria-busy"),
    ).toBe("true");
    expect(activity.getByText(/checking the past week of fills/)).toBeTruthy();
    // Localhost may be relaying an older hosted response without the two pending flags.
    first.resolve(
      Response.json({
        pending: true,
        brokerage: {
          ...linked,
          connections: linked.connections.map((connection) => ({
            ...connection,
            lastSyncError: "Holdings are still importing from the brokerage.",
          })),
        },
      }),
    );
    expect(await activity.findByText("Waiting for holdings")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Sync" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Sync" }));
    second.resolve(
      Response.json({ pending: false, brokerage: linked, historyImported: 3 }),
    );
    expect(await activity.findByText("Sync complete")).toBeTruthy();
    expect(activity.getByText(/3 added/)).toBeTruthy();
  });

  it("labels a delay in recent fills without claiming holdings are still importing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          pending: true,
          holdingsPending: false,
          historyPending: true,
          brokerage: linked,
        }),
      ),
    );
    render(
      <BrokerageConnect
        brokerage={linked}
        canManage
        busy={false}
        autoSync={false}
        onSnapshot={vi.fn()}
        onFeedback={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Sync" }));
    const activity = within(
      screen.getByRole("status", { name: "Brokerage activity" }),
    );
    expect(await activity.findByText("Waiting for recent fills")).toBeTruthy();
    expect(activity.queryByText("Waiting for holdings")).toBeNull();
  });

  it("shows the selected history window and reports the import separately from sync", async () => {
    const result = Promise.withResolvers<Response>();
    const request = vi.fn().mockReturnValue(result.promise);
    vi.stubGlobal("fetch", request);
    render(
      <BrokerageConnect
        brokerage={linked}
        canManage
        busy={false}
        autoSync={false}
        onSnapshot={vi.fn()}
        onFeedback={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Import past trades" }));
    const dialog = within(
      screen.getByRole("dialog", { name: "Import past trades" }),
    );
    fireEvent.click(dialog.getByRole("button", { name: "1 month" }));
    expect(dialog.getByRole("status").textContent).toContain(
      "Importing past trades · 1 month",
    );
    expect(request).toHaveBeenCalledWith(
      "/api/brokerage/history",
      expect.objectContaining({
        body: JSON.stringify({ lookback: "1m" }),
      }),
    );
    result.resolve(Response.json({ imported: 8, lookback: "1m" }));
    const activity = within(
      screen.getByRole("status", { name: "Brokerage activity" }),
    );
    expect(await activity.findByText("History import complete")).toBeTruthy();
    expect(activity.getByText(/Imported 8 closed lots/)).toBeTruthy();
  });

  it("warns about the all-history runtime and surfaces a structured timeout without crashing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      error: { code: "FUNCTION_INVOCATION_TIMEOUT", message: "Function invocation timed out" },
    }, { status: 504 })));
    render(<BrokerageConnect brokerage={linked} canManage busy={false} autoSync={false} onSnapshot={vi.fn()} onFeedback={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Import past trades" }));
    const dialog = within(screen.getByRole("dialog", { name: "Import past trades" }));
    expect(dialog.getByText("All history can take several minutes.")).toBeTruthy();
    const all = dialog.getByRole("button", {
      name: "All history",
      description: /All history can take several minutes/,
    });
    fireEvent.click(all);
    expect((await dialog.findByRole("alert")).textContent).toContain("timed out before confirming the import");
    expect((dialog.getByRole("button", { name: "All history" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText("History import complete")).toBeNull();
  });
});
