const API = "https://api.giphy.com/v1/gifs";
const KEY = import.meta.env?.VITE_GIPHY_API_KEY || "";

function requestUrl(path, params = {}) {
  if (!KEY) throw Error("GIPHY is not configured.");
  const url = new URL(API + path);
  url.searchParams.set("api_key", KEY);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}

async function get(url, signal) {
  const response = await fetch(url, { signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
  if (response.status === 429) throw Object.assign(Error("GIPHY's hourly limit has been reached. Try again later."), { status: 429 });
  if (!response.ok) throw Error("Couldn't load GIFs from GIPHY.");
  return response.json();
}

export async function searchGiphy(query, offset = 0, signal) {
  const params = { limit: 20, offset };
  if (query) params.q = query;
  const result = await get(requestUrl(query ? "/search" : "/trending", params), signal);
  const count = result.pagination.count;
  return { items: result.data.map(item => ({
    id: item.id, title: item.title || "GIF",
    url: item.images.original.url,
    preview: item.images.fixed_width.url,
    poster: item.images.fixed_width_still.url,
    ratio: Number(item.images.fixed_width.width) / Number(item.images.fixed_width.height) || 1,
    analytics: item.analytics,
  })), next: count && offset + count < result.pagination.total_count ? offset + count : null };
}

export function trackGiphy(analytics, action) {
  const url = analytics?.[action]?.url;
  try {
    if (new URL(url).hostname !== "giphy-analytics.giphy.com") return;
    fetch(url, { mode: "no-cors", credentials: "omit", referrerPolicy: "no-referrer" }).catch(() => {});
  } catch { /* Analytics must never interrupt messaging. */ }
}

export function createGifLoader(signal) {
  let batch;
  return async function load(id) {
    if (!/^[a-zA-Z0-9]+$/.test(id)) throw Error("Invalid GIF ID.");
    if (!batch || batch.ids.size >= 20) {
      const ids = new Set();
      const items = Promise.resolve().then(async () => {
        if (batch.ids === ids) batch = null;
        const result = await get(requestUrl("", { ids: [...ids].join(",") }), signal);
        return new Map(result.data.map(item => [item.id, item]));
      });
      batch = { ids, items };
    }
    batch.ids.add(id);
    return (await batch.items).get(id);
  };
}
