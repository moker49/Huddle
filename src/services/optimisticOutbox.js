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
    const clientRequestId = globalThis.crypto.randomUUID();
    const item = { ...input, clientRequestId, id: `pending-${Date.now()}-${++sequence}`, createdAt: new Date().toISOString(), kind: "user", reactions: [], status: "sending", account };
    items.set(item.id, item);
    emit();
    sendItem(item, { ...input, clientRequestId });
    return item;
  }
  function sendItem(item, input) {
    if (item.simulateFailure === true) {
      item.status = "failed";
      emit();
      return;
    }
    serial = serial.catch(() => {}).then(async () => {
      try { Object.assign(item, await send(input), { status: "confirmed" }); }
      catch { item.status = "failed"; }
      emit();
    });
  }
  function retry(id) {
    const item = items.get(id);
    if (!item || item.status !== "failed" || !item.clientRequestId) return;
    item.status = "sending";
    emit();
    const { topicId, body, authorId, authorName, authorAvatarUrl, attachments, replyToMessageId, clientRequestId, linkPreview, poll } = item;
    sendItem(item, { topicId, body, authorId, authorName, authorAvatarUrl, attachments, replyToMessageId, clientRequestId, linkPreview, poll });
  }
  function merge(account, topicId, messages) {
    if (!items.size) return messages;
    const previousSize = items.size;
    const ids = new Set(messages.map((message) => message.id));
    const requests = new Set(messages.map((message) => message.clientRequestId).filter(Boolean));
    const extra = [];
    for (const [key, item] of items) {
      if (item.account !== account || item.topicId !== topicId) continue;
      if ((item.status === "confirmed" && ids.has(item.id)) || (item.clientRequestId && requests.has(item.clientRequestId))) items.delete(key);
      else extra.push(item);
    }
    if (items.size !== previousSize) persist();
    if (!extra.length) return messages;
    // Preserve server sequence and insert local sends at their original timestamps.
    extra.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const merged = [];
    let next = 0;
    for (const message of messages) {
      while (next < extra.length && Date.parse(extra[next].createdAt) < Date.parse(message.createdAt)) {
        merged.push(extra[next++]);
      }
      merged.push(message);
    }
    return merged.concat(extra.slice(next));
  }
  function remove(id) { items.delete(id); emit(); }
  function subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
  return { enqueue, merge, remove, retry, subscribe };
}
