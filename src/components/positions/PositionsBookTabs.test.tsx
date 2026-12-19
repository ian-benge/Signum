/** @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PositionBook } from "@/lib/positions/types";
import { PositionsBookTabs } from "./PositionsBookTabs";

const account: PositionBook = {
  id: "individual",
  ownerId: "owner",
  title: "Schwab Individual",
  source: "snaptrade",
  accountValue: null,
  positionCount: 0,
  openCount: 0,
};

afterEach(() => {
  cleanup();
});

it("makes the owner’s brokerage trash button confirm removal even with zero lots", () => {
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
  const onDelete = vi.fn();
  const props = {
    books: [account],
    bookId: account.id,
    canEdit: true,
    onCreate: vi.fn(),
    onSelect: vi.fn(),
    onRename: vi.fn(),
    onDelete,
  };
  const view = render(<PositionsBookTabs {...props} />);
  expect(screen.getByRole("button", { name: "Only the linked account owner can remove this account." }))
    .toHaveProperty("disabled", true);

  view.rerender(<PositionsBookTabs {...props} canRemoveBrokerageAccount />);
  const remove = screen.getByRole("button", { name: "Remove Schwab Individual" });
  expect(remove).toHaveProperty("disabled", false);
  fireEvent.click(remove);
  const dialog = () => within(screen.getByRole("dialog", { name: "Remove Schwab Individual?" }));
  expect(onDelete).not.toHaveBeenCalled();
  fireEvent.click(dialog().getByRole("button", { name: "Cancel" }));
  expect(onDelete).not.toHaveBeenCalled();

  fireEvent.click(remove);
  fireEvent.click(dialog().getByRole("button", { name: "Remove account" }));
  expect(onDelete).toHaveBeenCalledExactlyOnceWith(account.id);
});
