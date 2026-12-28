const mediaUrl = url => typeof url === "string" && /^https:\/\/media\.gifsnap\.com\//i.test(url);
const options = { credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" };

export async function gifPage(query, page, signal) {
  const url = new URL("https://gifsnap.com/api/v1/gifs/" + (query ? "search" : "trending"));
  if (query) url.searchParams.set("q", query);
  url.searchParams.set("page", page);
  url.searchParams.set("limit", 20);
  const response = await fetch(url, { ...options, signal });
  if (!response.ok) throw Error("GIFs unavailable");
  const { data, pagination } = await response.json();
  const items = data.filter(item => mediaUrl(item.url)).map(item => ({
    id: item.content_id || item.id,
    title: item.title || "GIF",
    url: item.url,
    poster: mediaUrl(item.preview_url) ? item.preview_url : item.url,
    preview: mediaUrl(item.animated_preview?.url) && /^image\/(gif|webp)$/.test(item.animated_preview.mime_type)
      ? item.animated_preview.url : item.url,
    ratio: item.width > 0 && item.height > 0 ? Math.min(2, Math.max(0.6, item.width / item.height)) : 1,
  }));
  const next = pagination?.next_page;
  return { items, next: pagination?.has_next && Number.isInteger(next) && next > page ? next : null };
}

export async function gifFile(item, signal) {
  const response = await fetch(item.url, { ...options, signal });
  if (!response.ok) throw Error("Couldn't load this GIF. Try another.");
  const limit = 10 * 1048576;
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw Error("This GIF exceeds 10 MB. Try a smaller one.");
  }
  const blob = await response.blob();
  if (blob.size > limit) throw Error("This GIF exceeds 10 MB. Try a smaller one.");
  const header = String.fromCharCode(...new Uint8Array(await blob.slice(0, 12).arrayBuffer()));
  const extension = /^GIF8[79]a/.test(header) ? "gif" : header.startsWith("RIFF") && header.slice(8) === "WEBP" ? "webp" : null;
  if (!extension) throw Error("Unsupported GIF format. Try another.");
  return new File([blob], "reaction." + extension, { type: "image/" + extension });
}
