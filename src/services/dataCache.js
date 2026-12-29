// Memory-only cache. A scope change or mutation prevents older requests from
// repopulating it after the data or signed-in account has changed.
export function createDataCache() {
  let scope = null;
  let generation = 0;
  const versions = new Map();
  const values = new Map();
  const pending = new Map();
  const listeners = new Set();
  const keyFor = (action, body) => JSON.stringify([action, body]);
  // Keep one serialized snapshot for comparison and give each reader its own objects.
  const decode = json => json === undefined ? undefined : JSON.parse(json);

  function clear() {
    generation++;
    versions.clear();
    values.clear();
    pending.clear();
  }
  function setScope(next) {
    if (scope !== next) { scope = next; clear(); }
  }
  function invalidate(actions) {
    if (!actions) return clear();
    for (const action of actions) versions.set(action, (versions.get(action) || 0) + 1);
    for (const key of values.keys()) if (actions.includes(JSON.parse(key)[0])) values.delete(key);
    for (const key of pending.keys()) if (actions.includes(JSON.parse(key)[0])) pending.delete(key);
  }
  function onUpdate(listener) { listeners.add(listener); return () => listeners.delete(listener); }
  function peek(action, body) { return decode(values.get(keyFor(action, body))); }
  function seed(action, body, value) {
    const key = keyFor(action, body);
    if (!values.has(key)) values.set(key, JSON.stringify(value));
  }

  function fetchSnapshot(action, body, fetcher) {
    const key = keyFor(action, body);
    if (pending.has(key)) return pending.get(key);
    const current = generation;
    const actionVersion = versions.get(action) || 0;
    const promise = Promise.resolve().then(fetcher).then((value) => {
      const json = JSON.stringify(value);
      if (current !== generation || actionVersion !== (versions.get(action) || 0)) return json;
      const previous = values.get(key);
      values.set(key, json);
      if (previous !== undefined && previous !== json) {
        for (const listener of listeners) {
          try { listener(action, body); } catch (error) { console.error("Cache update listener failed", error); }
        }
      }
      return json;
    }).finally(() => { if (pending.get(key) === promise) pending.delete(key); });
    pending.set(key, promise);
    return promise;
  }

  function read(action, body, fetcher) {
    const key = keyFor(action, body);
    if (values.has(key)) {
      fetchSnapshot(action, body, fetcher).catch(() => {});
      return Promise.resolve(decode(values.get(key)));
    }
    return refresh(action, body, fetcher);
  }
  function refresh(action, body, fetcher) {
    return fetchSnapshot(action, body, fetcher).then(decode);
  }
  return { read, refresh, invalidate, setScope, onUpdate, peek, seed };
}
