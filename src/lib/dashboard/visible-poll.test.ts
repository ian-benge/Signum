/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import { pollWhileVisible } from "./visible-poll";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("coalesces wake-ups, serializes requests, and aborts obsolete work", async () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const visibility = () => document.dispatchEvent(new Event("visibilitychange"));
  const pending = Promise.withResolvers<void>();
  const pull = vi.fn<(signal: AbortSignal) => Promise<void>>(() => pending.promise);
  const stop = pollWhileVisible(pull, 1000, 100);
  try {
    await vi.advanceTimersByTimeAsync(99);
    expect(pull).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);
    visibility();
    expect(pull).toHaveBeenCalledOnce();
    pending.resolve();
    await vi.advanceTimersByTimeAsync(1000);
    expect(pull).toHaveBeenCalledTimes(2);
    hidden.mockReturnValue(true);
    visibility();
    await vi.advanceTimersByTimeAsync(3000);
    expect(pull).toHaveBeenCalledTimes(2);
    hidden.mockReturnValue(false);
    visibility();
    expect(pull).toHaveBeenCalledTimes(3);
  } finally {
    stop();
  }
  expect(pull.mock.calls[2][0].aborted).toBe(true);
  visibility();
  await vi.advanceTimersByTimeAsync(2000);
  expect(pull).toHaveBeenCalledTimes(3);
});
