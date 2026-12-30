// Snapshots stay in memory and are never shared between signed-in accounts.
export function createDataCache({ maxMessagePages = 32, maxMessageChars = 4_000_000 } = {}) {
  let scope = null;
  const values = new Map();
  const pending = new Map();
  const listeners = new Set();
  const keyFor = (action, body) => JSON.stringify([action, body]);
  const decode = json => json === undefined ? undefined : JSON.parse(json);

  function setScope(next) {
    if (scope !== next) { scope = next; invalidate(); }
  }

  function invalidate(actions, topicIds, linksChanged = false) {
    if (!actions) {
      values.clear();
      pending.clear();
      return;
    }
    if (!actions.length) return;
    for (const entries of [values, pending]) {
      for (const [key, entry] of entries) {
        if (!actions.includes(entry.action)) continue;
        if (!topicIds || !entry.topicId || topicIds.includes(entry.topicId)) {
          entries.delete(key);
        } else if (linksChanged && entry.action === "messages") {
          // Private links omit their ID, so a membership change can also reveal or hide them.
          if (entry.links?.has(undefined) || topicIds.some(id => entry.links?.has(id))) entries.delete(key);
          if (entries === pending) {
            entry.changedLinks ??= new Set();
            for (const id of topicIds) entry.changedLinks.add(id);
          }
        }
      }
    }
  }

  function onUpdate(listener) { listeners.add(listener); return () => listeners.delete(listener); }
  function peek(action, body) { return decode(values.get(keyFor(action, body))?.json); }
  function seed(action, body, value) {
    const key = keyFor(action, body);
    if (!values.has(key)) store(key, action, body, value, JSON.stringify(value));
  }

  function store(key, action, body, value, json, changedLinks) {
    const entry = { action, topicId: body.topicId, json };
    if (action === "messages") {
      const links = new Set();
      for (const row of value) {
        for (const item of row.attachments || []) if (item.type === "huddle") links.add(item.id);
        for (const item of row.reply_preview?.attachments || []) if (item.type === "huddle") links.add(item.id);
      }
      if (changedLinks && (links.has(undefined) || [...links].some(id => changedLinks.has(id)))) {
        values.delete(key);
        return;
      }
      entry.links = links;
    }
    values.delete(key);
    values.set(key, entry);
    if (action !== "messages") return;
    // Bound both the number of visits retained and the space used by large histories.
    let count = 0, chars = 0;
    for (const [id, page] of [...values].reverse()) {
      if (page.action !== "messages") continue;
      if (count >= maxMessagePages || chars + page.json.length > maxMessageChars) values.delete(id);
      else {
        count++;
        chars += page.json.length;
      }
    }
  }

  function fetchSnapshot(action, body, fetcher) {
    const key = keyFor(action, body);
    if (pending.has(key)) return pending.get(key).promise;
    const request = { action, topicId: body.topicId };
    request.promise = Promise.resolve().then(fetcher).then(value => {
      const json = JSON.stringify(value);
      // Invalidation or an account switch detaches the old request, even if a new one started.
      if (pending.get(key) !== request) return json;
      const previous = values.get(key);
      store(key, action, body, value, json, request.changedLinks);
      if (previous && previous.json !== json && values.has(key)) {
        for (const listener of listeners) {
          try { listener(action, body); } catch (error) { console.error("Cache update listener failed", error); }
        }
      }
      return json;
    }).finally(() => { if (pending.get(key) === request) pending.delete(key); });
    pending.set(key, request);
    return request.promise;
  }

  function read(action, body, fetcher) {
    const key = keyFor(action, body);
    const entry = values.get(key);
    if (entry) {
      values.delete(key);
      values.set(key, entry);
      fetchSnapshot(action, body, fetcher).catch(() => {});
      return Promise.resolve(decode(entry.json));
    }
    return refresh(action, body, fetcher);
  }
  function refresh(action, body, fetcher) {
    return fetchSnapshot(action, body, fetcher).then(decode);
  }
  async function prefetch(action, body, fetcher) {
    if (!values.has(keyFor(action, body))) await fetchSnapshot(action, body, fetcher);
  }
  return { read, refresh, prefetch, invalidate, setScope, onUpdate, peek, seed };
}
