import { request } from "../services/pocketbase.js";
import { gifMediaUrl } from "../services/giphy.js";
import { mediaHistoryChanges } from "../features/messages/mediaHistory.js";
import { webLinks } from "../features/messages/webLinks.js";
import { renderComposition } from "./canvasScene.js";
import { allowsPrefetch } from "./chatPrefetch.js";
import { copyText } from "./clipboard.js";
import { downloadAsset, progressivePreview, videoDuration, viewMedia } from "./media.js";
import { app, button, dismissOnBackdrop, el, huddleIcon, icon, toast } from "./ui.js";

const filters = {gallery:"Gallery",gifs:"GIFs",links:"Links",files:"Files"};
const month = new Intl.DateTimeFormat("en-US",{month:"long",year:"numeric"});

function linkRow(item) {
  const row = el("a","row item huddle-link",
    el("span","badge",huddleIcon("link")),
    el("span","grow huddle-info",el("strong","huddle-title-line",item.domain),el("small","",item.label)),
    icon("chevron_right"));
  row.href = item.href;
  row.target = "_blank";
  row.rel = "noopener noreferrer";
  return row;
}

function itemMenu(item,card,jump,signal) {
  const sheet = el("dialog","bottom-sheet");
  sheet.ariaLabel = "Media options";
  const actions = el("div","huddle-group");
  function action(label,glyph,run) {
    actions.append(button(label,() => { sheet.close(); return run(); },glyph,"item sheet-action"));
  }
  action("Jump to message","subdirectory_arrow_right",() => jump(item.target));
  if (item.type === "web") action("Copy link","link",async () =>
    toast(await copyText(item.href) ? "Link copied" : "Couldn't copy link"));
  else if (item.type === "file") action("Download","download",() => card.onclick());
  else if (item.type !== "huddle") action("Download","download",() => downloadAsset(item,signal));
  sheet.append(el("div","sheet-handle"),actions);
  dismissOnBackdrop(sheet);
  sheet.onclose = () => sheet.remove();
  app.append(sheet);
  sheet.showModal();
}

function bindMenu(card,open) {
  let start,timer,opened;
  const cancel = () => clearTimeout(timer);
  function show() {
    cancel();
    if (opened || !card.isConnected || card.closest("[inert],[hidden]")) return;
    opened = true;
    open();
  }
  card.onpointerdown = event => {
    opened = false;
    if (event.button !== 0) return;
    start = event;
    timer = setTimeout(show,500);
  };
  card.onpointermove = event => {
    if (start && Math.hypot(event.clientX-start.clientX,event.clientY-start.clientY)>8) cancel();
  };
  card.onpointercancel = card.onpointerup = card.onpointerleave = cancel;
  card.oncontextmenu = event => { event.preventDefault(); show(); };
  card.addEventListener("click",event => {
    if (!opened) return;
    opened = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  },true);
}

export function mediaTab(panel,{topicId,signal,jump,fileCard,linkCard}) {
  const buttons = el("div","connected-buttons media-filters");
  buttons.ariaLabel = "Media type";
  buttons.setAttribute("role","group");
  panel.append(buttons);
  let active = false, selected = "gallery", ready = false, warming = false;
  const states = {};
  let paused, release, settleFrame;
  const current = state => active && !paused && state === states[selected] && !signal.aborted && !document.hidden;
  // Let in-flight transfers finish, but defer rendering, decoding new tiles,
  // and starting detail requests until the pager has painted its final frame.
  function setMoving(moving) {
    cancelAnimationFrame(settleFrame);
    if (moving) {
      paused ??= new Promise(resolve => { release = resolve; });
      visible.disconnect();
    } else {
      settleFrame = requestAnimationFrame(() => {
        if (signal.aborted) return;
        paused = null;
        release();
        resume();
      });
    }
  }
  // Bound the burst of decodes just after landing. Only queue visible tiles.
  const upgrades = new Set();
  let upgrading = 0;
  function upgradeVisible() {
    while (upgrading < 2 && upgrades.size && current(states[selected])) {
      const tile = upgrades.values().next().value;
      upgrades.delete(tile);
      if (!tile.isConnected) continue;
      upgrading++;
      tile.loadPreview(false).finally(() => { upgrading--; upgradeVisible(); });
    }
  }
  const animations = new Map();
  function stopGif(card) {
    const image = animations.get(card);
    if (!image) return;
    image.removeAttribute("src");
    image.remove();
    animations.delete(card);
  }
  const visible = new IntersectionObserver(entries => {
    for (const {target:card,isIntersecting} of entries) {
      const state = states[selected];
      if (!isIntersecting || !current(state) || !state.scroll.contains(card)) {
        upgrades.delete(card);
        stopGif(card);
        continue;
      }
      if (card === state.more) {
        if (state.next && !state.error) load(state);
        continue;
      }
      if (card.loadPreview) upgrades.add(card);
      if (card.gif && !animations.has(card) && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        const image = el("img","gif-animation");
        image.alt = "";
        image.referrerPolicy = "no-referrer";
        image.onload = () => image.classList.add("loaded");
        image.onerror = () => { if (animations.get(card) === image) stopGif(card); };
        image.src = gifMediaUrl(card.gif,"preview");
        animations.set(card,image);
        card.append(image);
      }
    }
    upgradeVisible();
  });
  function observe() {
    visible.disconnect();
    upgrades.clear();
    for (const card of animations.keys()) stopGif(card);
    const state = states[selected];
    if (!current(state)) return;
    for (const tile of state.tiles) visible.observe(tile);
    if (state.next) visible.observe(state.more);
  }

  // Warm cached tiers in bounded batches. The visibility observer alone
  // requests the display tier, even when the pager exposes part of a neighbor.
  const queue = [];
  let workers = 0;
  function warm() {
    while (!paused && workers<3 && queue.length && allowsPrefetch() && !signal.aborted) {
      const tile = queue.shift();
      if (!tile.isConnected || !tile.loadPreview) continue;
      workers++;
      tile.loadPreview(true).finally(() => { workers--; warm(); });
    }
  }
  function tileFor(state,item) {
    const index = state.tiles.length;
    const tile = button("",() => { viewMedia(state.items,index,signal,state.tiles); },null,"gif-tile library-tile");
    state.tiles.push(tile);
    const kind = {photo:"Photo",video:"Video",remix:"Canvas",giphy:"GIF"}[item.type];
    tile.ariaLabel = "Open "+kind;
    const ratio = item.width/item.height || item.ratio || 1;
    tile.style.setProperty("--ratio",ratio);
    if (item.type === "remix") {
      item.render = async () => {
        const message = await request("media-canvas",{topicId,messageId:item.messageId});
        if (signal.aborted) throw Error("Huddle closed.");
        return renderComposition(message);
      };
      tile.append(el("span","media-duration",huddleIcon("layers")));
    }
    if (item.type === "video") tile.append(el("span","media-duration",icon("play_circle"),
      item.duration ? videoDuration(item.duration) : ""));
    if (item.type === "giphy") tile.gif = item;
    if (item.preview || tile.gif) {
      progressivePreview(item,tile,{observe:() => queue.push(tile),get paused() { return paused; }});
    } else tile.append(el("span","tile-placeholder",kind));
    if (current(state)) visible.observe(tile);
    return tile;
  }

  function append(state,item) {
    const heading = month.format(new Date(item.createdAt));
    if (heading !== state.month) {
      state.month = heading;
      state.group = el("div",state.grid ? "gif-grid" : "huddle-group");
      if (state.grid) {
        state.heights = [0,0];
        state.group.append(el("div","gif-column"),el("div","gif-column"));
      }
      state.list.append(el("h3","field-label",heading),state.group);
    }
    state.items.push(item);
    let card;
    if (state.grid) {
      card = tileFor(state,item);
      const col = state.heights[0] <= state.heights[1] ? 0 : 1;
      state.heights[col] += 1/(item.width/item.height || item.ratio || 1);
      state.group.children[col].append(card);
    } else {
      card = item.type === "file" ? fileCard(item) : item.type === "web" ? linkRow(item) : linkCard(item);
      state.group.append(card);
    }
    bindMenu(card,() => itemMenu(item,card,jump,signal));
  }

  function load(state) {
    if (signal.aborted) return;
    // A tap during warmup shares the existing request for that filter.
    state.loading ??= fetchPage(state).finally(() => {
      state.loading = null;
      if (state.dirty && current(state)) load(state);
    });
    return state.loading;
  }
  async function fetchPage(state) {
    const before = state.dirty ? null : state.next;
    state.dirty = false;
    state.error = false;
    visible.unobserve(state.more);
    state.scroll.ariaBusy = "true";
    if (before || !state.loaded) state.more.replaceChildren();
    try {
      const page = await request("media-page",{topicId,filter:state.key,before},{prefetch:!current(state)});
      if (paused) await paused;
      if (signal.aborted) return;
      if (!before) {
        for (const tile of state.tiles) {
          visible.unobserve(tile);
          stopGif(tile);
        }
        state.month = null;
        state.items = [];
        state.tiles = [];
        state.list.replaceChildren();
      }
      for (const item of page.items) {
        if (item.type === "text") {
          for (const link of webLinks(item.body)) append(state,{...item,...link,type:"web"});
        } else append(state,item);
      }
      state.loaded = true;
      state.next = page.next;
      const empty = state.key === "gallery" ? "No photos, videos, or canvases yet" : "No "+filters[state.key].toLowerCase()+" yet";
      state.more.textContent = page.next || state.items.length ? "" : empty;
      if (state.next && current(state)) visible.observe(state.more);
      warm();
    } catch {
      if (signal.aborted) return;
      state.error = true;
      if (!before) state.next = null;
      state.more.replaceChildren(button("Retry loading "+filters[state.key].toLowerCase(),() => load(state)));
    } finally {
      state.scroll.ariaBusy = "false";
    }
  }

  // The order of the buttons is also the priority of the first-page cache.
  // Keep pagination on demand, and let a selected filter skip the queue.
  async function warmPages() {
    if (warming || (!ready && !active)) return;
    warming = true;
    try {
      while (!paused && !signal.aborted && allowsPrefetch()) {
        const next = Object.values(states).find(state => state.dirty || (!state.loaded && !state.error));
        if (!next) break;
        await load(next);
      }
    } finally {
      warming = false;
    }
  }
  const changes = mediaHistoryChanges();
  function sync(messages,older) {
    for (const key of changes(messages,older)) {
      const state = states[key];
      if (!state.loaded && !state.loading) continue;
      state.dirty = true;
      if (current(state)) load(state);
    }
    warmPages();
  }
  function choose(key) {
    selected = key;
    for (const state of Object.values(states)) {
      state.button.setAttribute("aria-pressed",String(state.key === key));
      state.scroll.hidden = state.key !== key;
    }
    const state = states[key];
    if (active && !paused && (!state.loaded || state.dirty)) load(state);
    observe();
  }
  for (const [key,label] of Object.entries(filters)) {
    const option = button(label,() => choose(key));
    buttons.append(option);
    const list = el("div","library-list");
    const more = el("div","center library-status");
    const scroll = el("div","library-scroll",list,more);
    if (key==="gifs") scroll.prepend(Object.assign(el("img","giphy-attribution"),{
      src:"/giphy-attribution.png",alt:"Powered by GIPHY",loading:"lazy",
    }));
    panel.append(scroll);
    states[key] = {key,button:option,grid:key==="gallery" || key==="gifs",list,more,scroll,items:[],tiles:[]};
  }
  choose(selected);
  function enter(tab) {
    active = tab === "media";
    if (!paused || !active) choose(selected);
    warmPages();
  }
  function resume() {
    if (signal.aborted) return;
    choose(selected);
    warm();
    warmPages();
  }
  document.addEventListener("visibilitychange",() => {
    if (document.hidden) observe();
    else resume();
  },{signal});
  window.addEventListener("online",resume,{signal});
  navigator.connection?.addEventListener("change",() => { warm(); warmPages(); },{signal});
  signal.addEventListener("abort",() => {
    cancelAnimationFrame(settleFrame);
    release?.();
    visible.disconnect();
    for (const card of animations.keys()) stopGif(card);
    upgrades.clear();
    queue.length = 0;
  },{once:true});
  return {enter,sync,setMoving,chatReady() { ready = true; warmPages(); }};
}
