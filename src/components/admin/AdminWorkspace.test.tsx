/** @vitest-environment jsdom */

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminWorkspace } from "./AdminWorkspace";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

describe("Admin workspace", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("opens the demo team section with names and invitations without loading live queue data", async () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    render(<AdminWorkspace demoMode />);
    expect(
      await screen.findByRole("heading", { name: "Data Operations" }),
    ).toBeVisible();
    expect(
      screen.getByRole("combobox", { name: /Data Operations section/i }),
    ).toHaveValue("team");
    expect(
      screen.getByRole("list", { name: "Workspace members" }),
    ).toHaveTextContent("member@demo.local");
    expect(
      screen.getByRole("list", { name: "Pending workspace invitations" }),
    ).toHaveTextContent("analyst@example.com");
    expect(request).not.toHaveBeenCalled();
  });

  it("distinguishes loading and a failed list from an empty queue", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ error: "List unavailable" }, { status: 503 }),
      )
      .mockResolvedValueOnce(Response.json({ items: [] }));
    vi.stubGlobal("fetch", request);
    render(<AdminWorkspace demoMode={false} />);

    expect(screen.getByRole("status")).toHaveTextContent("Loading queue");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "List unavailable",
    );
    expect(
      screen.queryByText("No open identity issues."),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No open identity issues.")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("preserves the reload error after a successful row action", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          items: [{ id: "one", symbol: "VRT", status: "open" }],
        }),
      )
      .mockResolvedValueOnce(Response.json({ item: { id: "one" } }))
      .mockResolvedValueOnce(
        Response.json({ error: "Refresh failed" }, { status: 503 }),
      );
    vi.stubGlobal("fetch", request);
    render(<AdminWorkspace demoMode={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Resolve VRT" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Refresh failed",
    );
    expect(screen.getByRole("status")).toHaveTextContent("Marked resolved");
    expect(
      screen.queryByRole("button", { name: "Resolve VRT" }),
    ).not.toBeInTheDocument();
    expect(request.mock.calls[1][1].body).toBe(
      JSON.stringify({ id: "one", action: "resolve" }),
    );
  });
});
