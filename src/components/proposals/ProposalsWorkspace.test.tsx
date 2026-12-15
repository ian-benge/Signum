/** @vitest-environment jsdom */

import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtureProposals } from "@/lib/fixtures/proposals";
import { ProposalsWorkspace } from "./ProposalsWorkspace";

describe("Proposals workspace", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("focuses the first invalid field and associates each error", () => {
    render(<ProposalsWorkspace initialProposals={[]} />);
    const submit = screen.getByRole("button", { name: "Submit proposal" });
    const title = screen.getByLabelText("Proposal title");
    const detail = screen.getByLabelText("Rationale and requested change");
    fireEvent.click(submit);
    expect(title).toHaveFocus();
    expect(title).toHaveAccessibleDescription(
      "Enter a concise proposal title.",
    );
    fireEvent.change(title, { target: { value: "Review coverage" } });
    fireEvent.click(submit);
    expect(detail).toHaveFocus();
    expect(detail).toHaveAccessibleDescription(/Explain the requested change/);
  });

  it("renders one responsive queue, keeps long rationale readable and rolls back a failed request", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ error: "Cannot submit" }, { status: 503 }),
        ),
    );
    const detail = "Consider a new sector. ".repeat(12).trim();
    render(
      <ProposalsWorkspace
        initialProposals={[{ ...fixtureProposals[1], detail }]}
      />,
    );
    const queue = within(
      screen.getByRole("list", { name: "Proposal review queue" }),
    );
    expect(queue.getAllByRole("listitem")).toHaveLength(1);
    expect(queue.getByText(detail)).not.toBeVisible();
    fireEvent.click(queue.getByText("Read rationale"));
    expect(queue.getByText(detail)).toBeVisible();
    fireEvent.change(screen.getByLabelText("Proposal title"), {
      target: { value: "Review coverage" },
    });
    fireEvent.change(screen.getByLabelText("Rationale and requested change"), {
      target: { value: "Add IEF" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit proposal" }));
    expect(queue.getByText("Review coverage")).toBeVisible();
    expect(await screen.findByRole("alert")).toHaveTextContent("Cannot submit");
    expect(queue.queryByText("Review coverage")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Proposal title")).toHaveValue(
      "Review coverage",
    );
  });
});
