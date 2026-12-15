/** @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { emptyPositionsSnapshot } from "@/lib/positions/assemble";
import { PositionsMetricsStrip } from "./PositionsSummary";
import { PositionsPrivacyProvider } from "./privacy-context";
import { PositionsValuePrivacyToggle } from "./PositionsPrivacy";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function renderSummary() {
  const snapshot = emptyPositionsSnapshot(null, {
    viewerId: "viewer",
    ownerId: "viewer",
    canEdit: true,
    accountValue: 175000,
  });
  Object.assign(snapshot.summary, {
    openCount: 1,
    dayPnl: 100,
    dayPercent: 0.06,
    realizedTodayPnl: -150,
    accountValue: snapshot.accountValue,
    portfolioValue: snapshot.accountValue,
  });
  const save = vi.fn();
  render(
    <PositionsPrivacyProvider>
      <PositionsValuePrivacyToggle />
      <PositionsMetricsStrip snapshot={snapshot} onAccountValueChange={save} />
    </PositionsPrivacyProvider>,
  );
  return save;
}

it("keeps a combined daily loss separate from the open-only percentage", () => {
  renderSummary();
  expect(screen.getByText("−$50.00")).toBeTruthy();
  expect(screen.queryByText("+0.06%")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "1D" }));
  expect(screen.getByText("−$50.00")).toBeTruthy();
  expect(screen.queryByText("+0.06%")).toBeNull();
});

it("saves NAV once on explicit submit and masks the editor with the snapshot", () => {
  const save = renderSummary();
  expect(screen.getByText("$175,000.00")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Edit NAV" }));
  const input = screen.getByRole("spinbutton");
  fireEvent.change(input, { target: { value: "180000" } });
  fireEvent.blur(input);
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith(180000);
  fireEvent.click(screen.getByRole("button", { name: "Hide values" }));
  expect(screen.queryByRole("spinbutton")).toBeNull();
  expect(screen.queryByText("$175,000.00")).toBeNull();
});
