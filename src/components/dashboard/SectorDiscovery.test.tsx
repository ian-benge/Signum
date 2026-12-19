/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SectorDiscovery } from "./SectorDiscovery";

const models = { Companies: "gpt-6-luna", Themes: "gpt-6.3-astra" };

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("resumes a failed batch and saves only checked suggestions after explicit review", async () => {
  const item = {
    sectorId: "1",
    ticker: "MU",
    marketCap: 500,
    name: "Micron",
    reason: "Memory products",
    source: "https://example.com/ir",
    token: "micron",
  };
  const second = { ...item, sectorId: "2", ticker: "NVDA", token: "nvidia" };
  const replies = [
    Response.json({
      groups: [
        { name: "Memory", id: "1" },
        { name: "AI", id: "2" },
      ],
      batchSize: 1,
    }),
    Response.json({ proposals: [item], skipped: 0 }),
    Response.json({ error: "Try again" }, { status: 502 }),
    Response.json({ proposals: [second], skipped: 0 }),
    Response.json({ added: 1 }),
  ];
  const post = vi.fn<
    (url: string, init: RequestInit) => Promise<Response | undefined>
  >(async () => replies.shift());
  vi.stubGlobal("fetch", post);
  const onSaved = vi.fn();
  render(<SectorDiscovery onSaved={onSaved} models={models} />);
  fireEvent.click(screen.getByRole("button", { name: "Find new companies" }));
  expect(post).not.toHaveBeenCalled();
  expect(screen.getByText("GPT-6 Luna")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Search companies" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Try again");
  expect(screen.getByText("1 of 2 groups checked")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Retry search" }));
  await screen.findByText("2 of 2 groups checked");
  expect(
    post.mock.calls.map(([, options]) => JSON.parse(String(options.body))),
  ).toEqual([
    { action: "plan" },
    { action: "scan", ids: ["1"] },
    { action: "scan", ids: ["2"] },
    { action: "scan", ids: ["2"] },
  ]);
  expect(onSaved).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox", { name: "Add MU to Memory" }));
  fireEvent.click(screen.getByRole("button", { name: "Close search" }));
  fireEvent.click(screen.getByRole("button", { name: "Find new companies" }));
  expect(post).toHaveBeenCalledTimes(4);
  fireEvent.click(screen.getByRole("button", { name: "Add selected (1)" }));
  await screen.findByText("Added 1 membership to the heatmap.");
  expect(JSON.parse(String(post.mock.calls[4][1].body))).toEqual({
    action: "apply",
    proposals: [item],
  });
  expect(onSaved).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Close search" }));
  fireEvent.click(screen.getByRole("button", { name: "Find new companies" }));
  expect(
    screen.queryByRole("checkbox", { name: "Add MU to Memory" }),
  ).toBeNull();
  expect(screen.getByRole("checkbox", { name: "Add NVDA to AI" })).toBeTruthy();
  expect(post).toHaveBeenCalledTimes(5);
});

it("researches a topic and creates a theme from the reviewed subset", async () => {
  const companies = ["ABC", "DEF", "GHI"].map((ticker) => ({
    ticker,
    name: ticker + " Inc",
    token: ticker,
    reason: "Hardware supplier",
    marketCap: 2500000000,
    source: "https://example.org/ir",
  }));
  const idea = {
    name: "Frontier AI",
    thesis: "A new wave of infrastructure demand.",
    source: "https://example.org",
    companies,
  };
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ themes: [idea] }))
    .mockResolvedValueOnce(Response.json({ id: "created" }));
  vi.stubGlobal("fetch", fetcher);
  const onSaved = vi.fn();
  render(<SectorDiscovery onSaved={onSaved} models={models} />);
  fireEvent.click(screen.getByRole("button", { name: "New themes" }));
  expect(
    screen.getByRole("tab", { name: "Themes" }).getAttribute("aria-selected"),
  ).toBe("true");
  expect(screen.getByText("GPT-6.3 Astra")).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/Theme or company/), {
    target: { value: "Anthropic" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Research theme" }));
  await screen.findByText(idea.name);
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
    action: "themes",
    topic: "Anthropic",
  });
  const save = screen.getByRole("button", { name: "Create theme Frontier AI" });
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Add GHI to Frontier AI" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Close search" }));
  fireEvent.click(screen.getByRole("button", { name: "New themes" }));
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(
    (
      screen.getByRole("checkbox", {
        name: "Add GHI to Frontier AI",
      }) as HTMLInputElement
    ).checked,
  ).toBe(false);
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Add DEF to Frontier AI" }),
  );
  expect(save.hasAttribute("disabled")).toBe(true);
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Add DEF to Frontier AI" }),
  );
  fireEvent.click(save);
  await screen.findByText("Added to the shared heatmap.");
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
    action: "createTheme",
    theme: { ...idea, companies: companies.slice(0, 2) },
  });
  expect(onSaved).toHaveBeenCalledOnce();
});
