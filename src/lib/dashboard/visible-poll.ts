/**
 * A single visible-tab poll. Schedule from completion so a slow provider
 * cannot queue follow-up requests or overwrite a more recent response.
 * The callback owns its error UI; guard commits with signal.aborted.
 */
export function pollWhileVisible(
  pull: (signal: AbortSignal) => Promise<void>,
  cadenceMs: number,
  initialDelayMs = 0,
) {
  const controller = new AbortController();
  let timer: number;
  let busy = false;

  async function tick() {
    window.clearTimeout(timer);
    if (document.hidden || controller.signal.aborted || busy) return;
    busy = true;
    try {
      await pull(controller.signal);
    } finally {
      busy = false;
      if (!document.hidden && !controller.signal.aborted) {
        timer = window.setTimeout(tick, cadenceMs);
      }
    }
  }

  timer = window.setTimeout(tick, initialDelayMs);
  document.addEventListener("visibilitychange", tick);
  return () => {
    controller.abort();
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", tick);
  };
}
