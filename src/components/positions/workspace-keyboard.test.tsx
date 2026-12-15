/** @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { tabListKeyDown } from "./tablist-keyboard";
import { WorkspaceDialog } from "./WorkspaceDialog";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("moves focus and selection together without intercepting edits or reorder controls", () => {
  const select = vi.fn();
  render(
    <div role="tablist" onKeyDown={tabListKeyDown}>
      <button role="tab" aria-selected="true">Main</button>
      <input aria-label="Rename book" />
      <button>Move up</button>
      <button role="tab" aria-selected="false" tabIndex={-1} onClick={select}>Other</button>
    </div>,
  );
  const first = screen.getByRole("tab", { name: "Main" });
  const other = screen.getByRole("tab", { name: "Other" });
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "End" });
  fireEvent.keyDown(screen.getByRole("button"), { key: "ArrowDown" });
  expect(select).not.toHaveBeenCalled();
  fireEvent.keyDown(first, { key: "ArrowRight" });
  expect(document.activeElement).toBe(other);
  expect(select).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(other, { key: "ArrowRight" });
  expect(document.activeElement).toBe(first);
});

it("opens a native modal once, even as snapshot updates change its close callback", () => {
  // jsdom exposes <dialog> but not its top-layer methods.
  const show = vi.fn(function (this: HTMLDialogElement) {
    this.open = true;
  });
  HTMLDialogElement.prototype.showModal = show;
  HTMLDialogElement.prototype.close = vi.fn();
  const dismiss = vi.fn();
  function form(onDismiss: () => void) {
    return (
      <WorkspaceDialog labelledBy="title" onDismiss={onDismiss}>
        <h2 id="title">Edit coverage</h2>
        <input aria-label="Name" />
        <textarea aria-label="Notes" />
      </WorkspaceDialog>
    );
  }
  const { rerender } = render(form(vi.fn()));
  const notes = screen.getByLabelText("Notes");
  notes.focus();
  rerender(form(dismiss));
  expect(show).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(notes);
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  expect(dismiss).toHaveBeenCalledTimes(1);
});
