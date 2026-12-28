import { app, button, clearable, dismissOnBackdrop, el, input } from "./ui.js";
import { searchGiphy, trackGiphy } from "../services/giphy.js";

export function openGifPicker(attach, signal) {
  const dialog = el("dialog", "bottom-sheet gif-picker");
  dialog.ariaLabel = "Choose a GIF";
  const handle = el("div", "sheet-handle");
  handle.tabIndex = -1;
  handle.autofocus = true;
  const search = input("Search GIFs", "", "search");
  search.autocomplete = "off";
  const grid = el("div", "gif-grid");
  const columns = [el("div", "gif-column"), el("div", "gif-column")];
  grid.append(...columns);
  const more = el("div", "gif-more");
  const scroll = el("div", "gif-scroll", grid, more);
  const status = el("span", "");
  status.setAttribute("role", "status");
  dialog.append(handle, clearable(search), scroll,
    el("div", "gif-footer", status, Object.assign(el("img", "giphy-attribution"), { src: "/giphy-attribution.png", alt: "Powered By GIPHY" })));

  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let displayed = 0;
  let query = "", timer, listing;
  const paging = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) load();
  }, { root: scroll, rootMargin: "240px" });
  let page = 0;

  function choose(item) {
    trackGiphy(item.analytics, "onclick");
    dialog.close();
    attach(item);
  }

  function addTile(item) {
    const tile = button("", () => choose(item, tile), null, "gif-tile");
    tile.ariaLabel = item.title;
    tile.style.setProperty("--ratio", item.ratio);
    const img = el("img", "");
    img.alt = "";
    img.onload = () => trackGiphy(item.analytics, "onload");
    img.loading = "lazy";
    img.referrerPolicy = "no-referrer";
    img.onerror = () => {
      if (img.src !== item.url && !still) img.src = item.url;
      else {
        tile.remove();
        if (!grid.querySelector(".gif-tile") && !listing) {
          paging.unobserve(more);
          more.textContent = "Couldn't load previews. Try another search.";
        }
      }
    };
    img.src = still ? item.poster : item.preview;
    tile.append(img);
    columns[columns[0].offsetHeight <= columns[1].offsetHeight ? 0 : 1].append(tile);
  }

  async function load() {
    if (!dialog.open || listing || page === null || timer) return;
    paging.unobserve(more);
    more.textContent = "Loading GIFs...";
    const request = listing = new AbortController();
    const timeout = setTimeout(() => request.abort(), 15000);
    try {
      const result = await searchGiphy(query, page, request.signal);
      if (listing !== request || !dialog.open) return;
      for (const item of result.items) {
        addTile(item);
      }
      displayed += result.items.length;
      page = result.items.length ? result.next : null;
      more.textContent = displayed ? "" : "No GIFs found. Try another search.";
      if (page !== null) paging.observe(more);
    } catch {
      if (listing === request) more.replaceChildren("Couldn't load GIFs.", button("Retry", load));
    } finally {
      clearTimeout(timeout);
      if (listing === request) listing = null;
    }
  }

  function cancel() {
    clearTimeout(timer);
    paging.disconnect();
    listing?.abort();
    listing = null;
  }
  search.oninput = () => {
    cancel();
    query = search.value.trim();
    status.textContent = query ? "" : "Trending";
    columns.forEach(column => column.replaceChildren());
    displayed = 0;
    page = 0;
    scroll.scrollTop = 0;
    more.textContent = "Loading GIFs...";
    timer = setTimeout(() => { timer = null; load(); }, query ? 500 : 0);
  };
  const close = () => dialog.close();
  signal.addEventListener("abort", close, { once: true });
  dialog.onclose = () => {
    cancel();
    signal.removeEventListener("abort", close);
    dialog.remove();
  };
  dismissOnBackdrop(dialog);
  app.append(dialog);
  dialog.showModal();
  status.textContent = "Trending";
  load();
}
