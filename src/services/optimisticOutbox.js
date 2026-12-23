// Keep in-flight sends available when navigating between huddles.
export function createOptimisticOutbox(send) {
  const items = new Map();
  const storageKey = "huddle:optimistic-outbox:v1";
  try {
    for (const entry of JSON.parse(globalThis.localStorage?.getItem(storageKey) || "[]")) {
      if (entry?.key && entry.item?.account && entry.item?.topicId) {
        if (entry.item.status === "sending") entry.item.status = "failed";
        items.set(entry.key, entry.item);
      }
    }
  } catch { /* Continue with an in-memory outbox if storage is unavailable. */ }
  const listeners = new Set();
  let serial = Promise.resolve();
  let sequence = 0;
  function persist() {
    try { globalThis.localStorage?.setItem(storageKey, JSON.stringify([...items].map(([key, item]) => ({ key, item })))); }
    catch { /* Continue with an in-memory outbox if storage is unavailable. */ }
  }
  function emit() { persist(); for (const listener of listeners) listener(); }
  function enqueue(account, input) {
    const item = { ...input, id: `pending-${Date.now()}-${++sequence}`, createdAt: new Date().toISOString(), kind: "user", reactions: [], status: "sending", account };
    items.set(item.id, item);
    emit();
    sendItem(item, input);
    return item;
  }
  function sendItem(item, input) {
    serial = serial.catch(() => {}).then(async () => {
      try { Object.assign(item, await send(input), { status: "confirmed" }); }
      catch { item.status = "failed"; }
      emit();
    });
  }
  function retry(id) {
    const item = items.get(id);
    if (!item || item.status !== "failed") return;
    item.status = "sending";
    emit();
    const { topicId, body, authorId, authorName, authorAvatarUrl, replyToMessageId } = item;
    sendItem(item, { topicId, body, authorId, authorName, authorAvatarUrl, replyToMessageId });
  }
  function merge(account, topicId, messages) {
    const ids = new Set(messages.map((message) => message.id));
    const extra = [];
    for (const [key, item] of items) {
      if (item.account !== account || item.topicId !== topicId) continue;
      if (item.status === "confirmed" && ids.has(item.id)) items.delete(key);
      else extra.push(item);
    }
    persist();
    return [...messages, ...extra];
  }
  function remove(id) { items.delete(id); emit(); }
  function subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
  return { enqueue, merge, remove, retry, subscribe };
}
