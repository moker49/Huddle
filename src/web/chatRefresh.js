// Visibility restoration and realtime catch-up can arrive in the same frame.
// A change during a request needs one follow-up, even if the cache was invalidated.
export function createChatRefresh(load, signal, report) {
  let frame, running = false, dirty = false;
  function refresh() {
    if (signal.aborted || document.hidden) return;
    dirty = true;
    if (running || frame !== undefined) return;
    frame = requestAnimationFrame(async () => {
      frame = undefined;
      if (signal.aborted || document.hidden) return;
      running = true;
      dirty = false;
      try {
        await load();
      } catch (error) {
        dirty = false;
        if (!signal.aborted) report(error);
      } finally {
        running = false;
        if (dirty) refresh();
      }
    });
  }
  signal.addEventListener("abort", () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
  }, { once: true });
  return refresh;
}
