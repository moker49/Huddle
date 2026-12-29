// Keep thumbnail bytes in memory independently of the short-lived download token.
// Never cache a mounted image node: it would retain its entire chat.
export function createThumbnailCache({ maxEntries = 96, maxBytes = 12 * 1024 * 1024 } = {}) {
  const entries = new Map();
  const pending = new Map();
  let bytes = 0;

  function remove(key) {
    const entry = entries.get(key);
    pending.delete(key);
    if (!entry) return;
    URL.revokeObjectURL(entry.url);
    bytes -= entry.size;
    entries.delete(key);
  }
  function clear() {
    for (const key of entries.keys()) remove(key);
    pending.clear();
  }
  function get(key) {
    const entry = entries.get(key);
    if (entry) {
      entries.delete(key);
      entries.set(key, entry);
    }
    return entry;
  }

  function load(key, download) {
    const cached = get(key);
    if (cached) return Promise.resolve(cached);
    if (pending.has(key)) return pending.get(key);
    const task = Promise.resolve().then(download).then(async blob => {
      if (!blob || pending.get(key) !== task || blob.size > maxBytes) return;
      const url = URL.createObjectURL(blob);
      const image = new Image();
      try {
        image.src = url;
        await image.decode();
      } catch (error) {
        URL.revokeObjectURL(url);
        throw error;
      }
      if (pending.get(key) !== task) {
        URL.revokeObjectURL(url);
        return;
      }
      const entry = { url, size: blob.size, image };
      entries.set(key, entry);
      bytes += entry.size;
      while (entries.size > maxEntries || bytes > maxBytes) remove(entries.keys().next().value);
      return entry;
    }).finally(() => {
      if (pending.get(key) === task) pending.delete(key);
    });
    pending.set(key, task);
    return task;
  }
  return { get, load, remove, clear };
}
