import { app, button, clearable, dismissOnBackdrop, el, input } from "./ui.js";
import { gifFile, gifPage } from "../services/gifsnap.js";

export function openGifPicker(attach, signal) {
  const dialog = el("dialog", "bottom-sheet gif-picker");
  dialog.ariaLabel = "Choose a GIF";
  const handle = el("div", "sheet-handle");
  handle.tabIndex = -1;
  handle.autofocus = true;
  const search = input("Search GIFs", "", "search");
  search.autocomplete = "off";
  const grid = el("div", "gif-grid");
  const more = el("div", "gif-more");
  const scroll = el("div", "gif-scroll", grid, more);
  const status = el("span", "");
  status.setAttribute("role", "status");
  dialog.append(handle, clearable(search), scroll,
    el("div", "gif-footer", status, el("span", "", "Powered by GifSnap")));

  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const seen = new Set();
  let query = "", timer, listing, selection;
  const paging = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) load();
  }, { root: scroll, rootMargin: "240px" });
  let page = 1;

  async function choose(item, tile) {
    if (selection) return;
    const request = selection = new AbortController();
    const timeout = setTimeout(() => request.abort(), 20000);
    tile.classList.add("loading");
    status.textContent = "Adding GIF...";
    try {
      const file = await gifFile(item, request.signal);
      if (!dialog.open || selection !== request || signal.aborted) return;
      dialog.close();
      attach(file);
    } catch (error) {
      if (selection === request) status.textContent = error.name === "AbortError" ? "GIF timed out. Try again." : error.message;
    } finally {
      clearTimeout(timeout);
      tile.classList.remove("loading");
      if (selection === request) selection = null;
    }
  }

  function addTile(item) {
    const tile = button("", () => choose(item, tile), null, "gif-tile");
    tile.ariaLabel = item.title;
    tile.style.setProperty("--ratio", item.ratio);
    const img = el("img", "");
    img.alt = "";
    img.loading = "lazy";
    img.referrerPolicy = "no-referrer";
    img.onerror = () => {
      if (img.src !== item.url && !still) img.src = item.url;
      else {
        tile.remove();
        if (!grid.childElementCount && !listing) {
          paging.unobserve(more);
          more.textContent = "Couldn't load previews. Try another search.";
        }
      }
    };
    img.src = still ? item.poster : item.preview;
    tile.append(img);
    grid.append(tile);
  }

  async function load() {
    if (!dialog.open || listing || !page || timer) return;
    paging.unobserve(more);
    more.textContent = "Loading GIFs...";
    const request = listing = new AbortController();
    const timeout = setTimeout(() => request.abort(), 15000);
    try {
      const result = await gifPage(query, page, request.signal);
      if (listing !== request || !dialog.open) return;
      const before = seen.size;
      for (const item of result.items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        addTile(item);
      }
      page = seen.size > before ? result.next : null;
      more.textContent = seen.size ? "" : "No GIFs found. Try another search.";
      if (page) paging.observe(more);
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
    selection?.abort();
    listing = selection = null;
  }
  search.oninput = () => {
    cancel();
    query = search.value.trim();
    status.textContent = query ? "" : "Trending";
    grid.replaceChildren();
    seen.clear();
    page = 1;
    scroll.scrollTop = 0;
    more.textContent = "Loading GIFs...";
    timer = setTimeout(() => { timer = null; load(); }, query ? 300 : 0);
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
