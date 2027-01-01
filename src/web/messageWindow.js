import { cachedMatches, historySlice, searchFields, searchPattern } from "../features/messages/messageSearch.js";
import { mapPocketBaseMessage } from "../services/messageService.js";
import { request } from "../services/pocketbase.js";
import { cachedLinkTitle } from "./linkPreview.js";
import { button, el, header, huddleIcon, input, toast, tool } from "./ui.js";

// Only mark message content. Names, timestamps, reply excerpts and poll totals
// may contain the same text but aren't part of the search index.
function markText(node,pattern) {
  const text = node.data;
  let from = 0;
  const fragment = document.createDocumentFragment();
  for (const match of text.matchAll(pattern)) {
    fragment.append(text.slice(from,match.index),el("mark","",match[0]));
    from = match.index + match[0].length;
  }
  if (!from) return false;
  fragment.append(text.slice(from));
  node.replaceWith(fragment);
  return true;
}

function highlight(entry,message,pattern) {
  const marks = entry.querySelectorAll("mark");
  for (const mark of marks) mark.replaceWith(mark.textContent);
  entry.querySelector(".match-excerpt")?.remove();
  if (marks.length) entry.normalize();
  if (!pattern || message.isDeleted) return;
  let found = false;
  for (const part of entry.querySelectorAll(".bubble, .bubble.editing-line > span, .message-url, .web-preview-info strong, .poll-card > strong, .poll-option > .grow, .huddle-link[title] .huddle-title-line")) {
    for (const node of [...part.childNodes]) {
      if (node.nodeType === Node.TEXT_NODE && markText(node,pattern)) found = true;
    }
  }
  // A rendered link card or remix can replace the original searchable text.
  if (!found) {
    const field = searchFields(message,cachedLinkTitle(message)).find(value => value.search(pattern) !== -1);
    if (!field) return;
    const excerpt = el("small","match-excerpt",field);
    markText(excerpt.firstChild,pattern);
    entry.append(excerpt);
  }
}

export function messageWindow({panel,thread,topicId,title,target,pinsOnly,close,signal,live,pins,draw}) {
  const searching = !target;
  const field = input(pinsOnly ? "Search pinned messages" : "Search messages");
  field.maxLength = 256;
  field.enterKeyHint = "search";
  field.autocomplete = "off";
  field.spellcheck = false;
  const status = el("span","grow");
  status.setAttribute("role","status");
  const older = tool("Older match",huddleIcon("arrow-up"));
  const newer = tool("Newer match",huddleIcon("arrow-down"));
  older.onclick = () => navigate(1);
  newer.onclick = () => navigate(-1);
  const latest = tool("Jump to latest","expand_more",() => close(true));
  latest.classList.add("scroll-bottom-fab");
  if (searching) {
    panel.classList.add("search-mode");
    panel.append(header(field,tool("Close","close",() => close())),el("div","row search-results",status,older,newer));
  } else panel.append(header(title,() => close()));
  panel.append(el("div","thread-container",thread,latest));

  let rows = [], hasOlder = false, hasNewer = false, selected;
  let query = "", pattern, hits = [], index = 0, total = 0, next, timer;
  let revision = 0, move = 0, pending = false, loading = false, paging = false;
  let pinned, manual = false;
  const entryFor = id => document.getElementById("history-"+id)?.closest(".message-entry");
  const valid = token => !signal.aborted && token === move;
  function updateStatus() {
    status.textContent = !query ? "" : total ? (index+1)+" of "+total : pending ? "Searching…" : "No results";
    older.disabled = !query || index+1 >= total || paging;
    newer.disabled = !query || !index || paging;
  }

  function paint(row) {
    const entry = entryFor(row.id);
    if (!entry) return;
    entry.classList.toggle("message-highlight",row.id === selected);
    highlight(entry,row,!pinned || pinned.has(row.id) ? pattern : null);
  }
  function updateLatest() {
    const visible = !searching || hasNewer || thread.scrollHeight-thread.scrollTop-thread.clientHeight > 60;
    latest.classList.toggle("visible",visible);
    latest.tabIndex = visible ? 0 : -1;
  }
  function center() {
    const entry = entryFor(selected);
    if (!entry) return;
    const node = entry.querySelector("mark") || entry;
    const rect = node.getBoundingClientRect();
    thread.scrollTop += rect.top-thread.getBoundingClientRect().top+(rect.height-thread.clientHeight)/2;
    lastTop = thread.scrollTop;
    updateLatest();
  }
  function render(keepPosition = false) {
    const top = thread.getBoundingClientRect().top;
    const anchor = keepPosition && [...thread.querySelectorAll(".bubble")].find(node => node.getBoundingClientRect().bottom>top);
    const offset = anchor && anchor.getBoundingClientRect().top;
    const fragment = document.createDocumentFragment();
    if (hasOlder) fragment.append(button("Older messages",() => extend("older"),"expand_less"));
    draw(rows,fragment);
    if (hasNewer) fragment.append(button("Newer messages",() => extend("newer"),"expand_more"));
    thread.replaceChildren(fragment);
    for (const row of rows) paint(row);
    const replacement = anchor && document.getElementById(anchor.id);
    if (replacement) thread.scrollTop += replacement.getBoundingClientRect().top-offset;
    else if (selected) center();
    else thread.scrollTop = thread.scrollHeight;
    lastTop = thread.scrollTop;
    updateLatest();
  }
  function recent(at) {
    const page = live();
    const end = Math.min(page.messages.length,at === undefined ? page.messages.length : at+26);
    const slice = historySlice(page.messages,end-51,end);
    rows = slice.rows;
    hasOlder = slice.older || page.hasOlderMessages;
    hasNewer = slice.newer;
    render();
  }
  async function fetchWindow(messageId,direction) {
    const page = await request("message-window",{topicId,messageId,direction});
    return {...page,messages:page.messages.map(mapPocketBaseMessage)};
  }
  async function extend(direction) {
    if (loading || !rows.length) return;
    const token = move;
    const before = direction === "older";
    const edge = before ? rows[0] : rows.at(-1);
    loading = true;
    try {
      const page = await fetchWindow(edge.id,direction);
      if (!valid(token)) return;
      if (before) hasOlder = page.older;
      else hasNewer = page.newer;
      // Discard only the distant edge, preserving a continuous scrollable window.
      const combined = before ? page.messages.concat(rows) : rows.concat(page.messages);
      const slice = before ? historySlice(combined,0,150) : historySlice(combined,combined.length-150,combined.length);
      rows = slice.rows;
      hasOlder ||= slice.older;
      hasNewer ||= slice.newer;
      render(true);
    } catch (error) {
      if (valid(token)) toast(error.message);
    } finally {
      if (valid(token)) loading = false;
    }
  }
  let lastTop = 0;
  thread.addEventListener("scroll",() => {
    const y = thread.scrollTop;
    updateLatest();
    if (y < lastTop && y < 180 && hasOlder) extend("older");
    if (y > lastTop && thread.scrollHeight-y-thread.clientHeight < 180 && hasNewer) extend("newer");
    lastTop = y;
  },{passive:true});

  async function jump(id) {
    if (!id) return;
    const token = ++move;
    loading = false;
    selected = id;
    thread.querySelector(".message-highlight")?.classList.remove("message-highlight");
    if (!entryFor(id)) {
      const at = live().messages.findIndex(m => m.id === id);
      if (at >= 0) recent(at);
    }
    if (entryFor(id)) {
      entryFor(id).classList.add("message-highlight");
      center();
      return;
    }
    loading = true;
    if (!rows.length) thread.replaceChildren(el("p","center","Loading messages…"));
    try {
      const page = await fetchWindow(id,"around");
      if (!valid(token)) return;
      rows = page.messages;
      hasOlder = page.older;
      hasNewer = page.newer;
      render();
    } catch (error) {
      if (!valid(token)) return;
      if (!rows.length) thread.replaceChildren(button("Retry loading messages",() => jump(id)));
      toast(error.message);
    } finally {
      if (valid(token)) loading = false;
    }
  }
  function search(before) {
    return request("message-search",{topicId,query,pins:pinsOnly,before});
  }
  async function navigate(delta) {
    const to = index+delta;
    if (to < 0 || to >= total || paging) return;
    field.blur();
    manual = true;
    if (to >= hits.length) {
      const token = revision;
      paging = true;
      updateStatus();
      try {
        const page = await search(next);
        if (signal.aborted || token !== revision) return;
        hits.push(...page.ids);
        next = page.next;
        total = hits.length-page.ids.length+page.total;
      } catch (error) {
        if (token === revision && !signal.aborted) toast(error.message);
      } finally {
        if (token === revision) { paging = false; updateStatus(); }
      }
    }
    if (!hits[to] || signal.aborted) return;
    index = to;
    updateStatus();
    jump(hits[index]);
  }
  function changeQuery() {
    const value = field.value.trim();
    if (query === value) return;
    query = value;
    const token = ++revision;
    clearTimeout(timer);
    move++;
    loading = paging = manual = false;
    pinned = pinsOnly ? new Set(pins().map(m => m.id)) : null;
    pattern = searchPattern(query);
    pending = !!query;
    selected = undefined;
    index = 0;
    next = null;
    hits = query ? cachedMatches(live().messages,query,pinned,cachedLinkTitle) : [];
    total = hits.length;
    updateStatus();
    if (!query) {
      if (pinsOnly) { rows = []; hasOlder = hasNewer = false; render(); }
      else recent();
      return;
    }
    for (const row of rows) paint(row);
    if (hits.length) jump(hits[0]);
    timer = setTimeout(async () => {
      try {
        const page = await search();
        if (signal.aborted || token !== revision) return;
        hits = page.ids;
        total = page.total;
        next = page.next;
        pending = false;
        index = manual && hits.includes(selected) ? hits.indexOf(selected) : 0;
        updateStatus();
        if (hits[index] && hits[index] !== selected) jump(hits[index]);
        else if (!total) {
          selected = undefined;
          thread.querySelector(".message-highlight")?.classList.remove("message-highlight");
        }
      } catch {
        if (signal.aborted || token !== revision) return;
        pending = false;
        updateStatus();
        status.textContent = total ? status.textContent+" · Cached only" : "Search unavailable";
      }
    },250);
  }
  field.oninput = event => { if (!event.isComposing) changeQuery(); };
  field.oncompositionend = changeQuery;
  field.onfocus = () => requestAnimationFrame(() => { if (document.activeElement === field) field.select(); });
  field.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      navigate(event.key === "ArrowUp" ? 1 : -1);
      return;
    }
    if (event.key !== "Enter") return;
    event.preventDefault();
    field.blur();
  };
  panel.onkeydown = event => {
    if (event.key === "Escape" && !document.querySelector("dialog[open]")) close();
  };
  const resize = new ResizeObserver(() => { if (selected && !signal.aborted) center(); });
  resize.observe(thread);
  signal.addEventListener("abort",() => { clearTimeout(timer); resize.disconnect(); },{once:true});
  updateStatus();
  updateLatest();
  if (searching) {
    if (!pinsOnly) recent();
    field.focus({preventScroll:true});
  } else jump(target);
  return {jump,rows:() => rows,refresh:() => render(true),paint};
}
