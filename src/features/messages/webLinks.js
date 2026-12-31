export function* webLinks(text) {
  for (const match of text.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"\u0000-\u001f]+/gi)) {
    let label = match[0].replace(/[.,!?;:'”’…]+$/u, "");
    for (const [left,right] of [["(",")"],["[","]"],["{","}"]]) {
      let extra = label.split(right).length - label.split(left).length;
      while (extra-- > 0 && label.endsWith(right)) label = label.slice(0,-1);
    }
    let url;
    try { url = new URL(/^www\./i.test(label) ? "https://" + label : label); }
    catch { continue; }
    if (!url.hostname.includes(".") || url.username || url.password) continue;
    const href = url.href;
    url.hash = "";
    yield { label, index:match.index, href, key:url.href, domain:url.hostname };
  }
}

// A sent message takes ownership of a draft fetch. Clearing the composer must not abort it.
export function previewStore(load) {
  const entries = new Map();
  function peek(key) {
    const item = entries.get(key);
    if (item?.expires > Date.now()) return item;
    entries.delete(key);
  }
  function get(key, draft = false, input) {
    const prior = peek(key);
    if (prior) {
      if (!draft) prior.draft = false;
      return prior;
    }
    const controller = new AbortController();
    const item = { draft, controller, expires:Infinity };
    entries.set(key,item);
    item.ready = load(key,controller.signal,input).catch(() => {
      // A failed warmup must not mask a successful foreground read.
      if (entries.get(key) === item) entries.delete(key);
      return null;
    }).then(value => {
      item.value = value || null;
      item.expires = Date.now() + (value ? 86400000 : 60000);
      if (entries.size > 64) {
        for (const [k,v] of entries) if (v.expires !== Infinity) { entries.delete(k); break; }
      }
      return item.value;
    });
    return item;
  }
  function cancel(key) {
    const item = entries.get(key);
    if (item?.draft && item.value === undefined) {
      entries.delete(key);
      item.controller.abort();
    }
  }
  function clear() {
    for (const item of entries.values()) item.controller.abort();
    entries.clear();
  }
  return { get, cancel, peek, clear };
}
