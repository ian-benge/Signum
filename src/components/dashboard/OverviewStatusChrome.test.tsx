/** @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { OverviewStatusChrome } from "./OverviewStatusChrome";
import type { AttentionItem } from "@/lib/market-data/overview-attention";

const asOf = "2026-08-14T18:40:02.000Z";
const items: AttentionItem[] = [{
  id: "driver-tlt",
  kind: "driver",
  kicker: "Pulse driver",
  print: "TLT −0.62%",
  ticker: "TLT",
}];

afterEach(cleanup);

it("puts the feed, update time, and session together beside the title", () => {
  const selectSymbol = vi.fn();
  render(
    <OverviewStatusChrome
      asOf={asOf}
      session="regular"
      coverageLabel="Real-time — IEX"
      latencyClass="realtime"
      items={items}
      onSelectSymbol={selectSymbol}
    />,
  );
  const title = screen.getByRole("heading", { name: "Market Overview" });
  const trust = screen.getByRole("group", { name: "Data trust" });
  expect(title.nextElementSibling).toBe(trust);
  expect(within(trust).getByText("Real-time — IEX")).toBeTruthy();
  expect(trust.querySelector("time")?.dateTime).toBe(asOf);
  expect(within(trust).getByText("Regular session")).toBeTruthy();
  expect(screen.queryByText("Provider health")).toBeNull();
  expect(screen.queryByText("Next scheduled brief")).toBeNull();
  fireEvent.click(within(screen.getByRole("region", { name: "Attention" })).getByRole("button", { name: "Select TLT" }));
  expect(selectSymbol).toHaveBeenCalledExactlyOnceWith("TLT");
});

it("omits the timestamp when market data is unavailable", () => {
  render(<OverviewStatusChrome asOf={asOf} latencyClass="unavailable" items={[]} />);
  const trust = screen.getByRole("group", { name: "Data trust" });
  expect(trust.querySelector("time")).toBeNull();
  expect(within(trust).getByText("Market update time unavailable")).toBeTruthy();
});
