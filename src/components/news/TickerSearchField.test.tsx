/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TickerSearchField } from "./TickerSearchField";

afterEach(cleanup);

it("accepts a valid ticker outside the suggestions without a holdings list", () => {
  const onAdd = vi.fn();
  render(<TickerSearchField selected={[]} onAdd={onAdd} onRemove={vi.fn()} />);
  const field = screen.getByRole("combobox", { name: "Filter by ticker" });
  fireEvent.change(field, { target: { value: "leco" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(onAdd).toHaveBeenCalledExactlyOnceWith("LECO");
});
