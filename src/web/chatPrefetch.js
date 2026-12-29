// Home rows are laid out in one vertical column, in display order.
export function visibleTopicIds(rows, top, bottom) {
  if (bottom <= top) return [];
  let first = 0, end = rows.length;
  while (first < end) {
    const middle = (first + end) >>> 1;
    if (rows[middle].getBoundingClientRect().bottom <= top) first = middle + 1;
    else end = middle;
  }
  const ids = [];
  for (let i = first; i < rows.length; i++) {
    const rect = rows[i].getBoundingClientRect();
    if (rect.top >= bottom) break;
    if (rect.bottom > top && rect.height > 0) ids.push(rows[i].dataset.topicId);
  }
  return ids;
}

export function watchVisibleChats(list, bar, signal, preloadChat, prefetchChat) {
  const connection = navigator.connection;
  const viewport = window.visualViewport;
  const enabled = () => !signal.aborted && !document.hidden && navigator.onLine !== false &&
    !connection?.saveData && !["slow-2g", "2g"].includes(connection?.effectiveType);
  let timer, idle, loading = false, moduleStarted = false;
  let queue = [];

  async function drain() {
    if (loading) return;
    loading = true;
    try {
      while (queue.length && enabled()) {
        const id = queue.shift();
        try { await prefetchChat(id); }
        catch { /* A foreground read can retry without a background error banner. */ }
      }
    } finally { loading = false; }
  }

  function start() {
    idle = undefined;
    if (!enabled()) return;
    const top = Math.max(bar.getBoundingClientRect().bottom, viewport?.offsetTop ?? 0);
    const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
    queue = visibleTopicIds(list.querySelectorAll("[data-topic-id]"), top, bottom);
    if (queue.length && !moduleStarted) {
      moduleStarted = true;
      preloadChat().catch(() => { moduleStarted = false; });
    }
    drain();
  }

  function pause() {
    clearTimeout(timer);
    if (idle !== undefined) window.cancelIdleCallback(idle);
    idle = undefined;
    // Leave the current request available to a user opening that same chat.
    queue = [];
  }
  function schedule() {
    pause();
    if (!enabled()) return;
    timer = setTimeout(() => {
      if (window.requestIdleCallback) idle = window.requestIdleCallback(start, { timeout: 1000 });
      else start();
    }, 180);
  }

  for (const target of [window, viewport]) {
    target?.addEventListener("scroll", schedule, { passive: true, signal });
    target?.addEventListener("resize", schedule, { signal });
  }
  document.addEventListener("visibilitychange", schedule, { signal });
  window.addEventListener("online", schedule, { signal });
  window.addEventListener("offline", pause, { signal });
  connection?.addEventListener?.("change", schedule, { signal });
  signal.addEventListener("abort", pause, { once: true });
  return schedule;
}
