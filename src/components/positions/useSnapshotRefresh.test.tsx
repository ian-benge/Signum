/** @vitest-environment jsdom */

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useSnapshotRefresh } from "./useSnapshotRefresh";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("waits for the page snapshot to age and coalesces focus, visibility and timer refreshes", async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const refresh = vi.fn(async () => {});
  renderHook(() => useSnapshotRefresh("book", refresh));
  window.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(14_999);
  expect(refresh).not.toHaveBeenCalled();
  visibility.mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(refresh).not.toHaveBeenCalled();
  visibility.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(1_000);
  window.dispatchEvent(new Event("focus"));
  expect(refresh).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(14_000);
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("aborts stale selections and never overlaps requests for the same view", async () => {
  vi.useFakeTimers();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const refresh = vi.fn((signal: AbortSignal) =>
    new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve())),
  );
  const { rerender, unmount } = renderHook(
    (scope: string) => useSnapshotRefresh(scope, refresh, true),
    { initialProps: "list" },
  );
  rerender("sector");
  expect(refresh).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(45_000);
  window.dispatchEvent(new Event("focus"));
  expect(refresh).toHaveBeenCalledTimes(1);
  rerender("list");
  expect(refresh.mock.calls[0][0].aborted).toBe(true);
  expect(refresh).toHaveBeenCalledTimes(2);
  unmount();
  expect(refresh.mock.calls[1][0].aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});
