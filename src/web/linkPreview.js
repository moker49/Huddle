import { previewStore, webLinks } from "../features/messages/webLinks.js";
import { pb } from "../services/pocketbase.js";
import { el, huddleIcon } from "./ui.js";
import { fadeIn } from "./motion.js";

// Draft and sent views share an immutable snapshot ID, never a URL cache key.
const previews = previewStore(async (key, signal, {url, message, background}) => {
  const result = await pb.send(url ? "/api/link-preview" : "/api/huddle/link-snapshot", {
    method:"POST", signal:AbortSignal.any([signal, AbortSignal.timeout(14000)]),
    body:url ? {url,key} : {topicId:message.topicId,messageId:message.id,key},
    ...(background ? {fetch:(path,init) => fetch(path,{...init,priority:"low"})} : {}),
  });
  const { preview } = result;
  if (preview?.image) {
    const image = new Image();
    image.src = preview.image;
    try { await image.decode(); }
    catch { delete preview.image; }
  }
  return preview ? result : null;
});
pb.authStore.onChange(() => previews.clear());

export function prefetchLinkPreview(message) {
  return previews.get(message.linkPreview,false,{message,background:true}).ready;
}

export function composerPreview(field, signal, owner, topic) {
  const toggle = el("button","tool preview-toggle");
  toggle.type = "button";
  toggle.hidden = true;
  toggle.ariaLabel = "Link preview";
  let url, key, enabled, timer, pasted;
  const setting = "huddle:link-only:" + owner + ":" + topic;
  let disabledUrl;
  try { disabledUrl = sessionStorage.getItem(setting); } catch {}
  function stop() {
    clearTimeout(timer);
    previews.cancel(key);
  }
  function update(immediate) {
    key = url && owner + ":" + crypto.randomUUID();
    toggle.hidden = !url;
    field.classList.toggle("has-link",!!key);
    if (!key) return;
    if (!toggle.childElementCount) toggle.append(huddleIcon("card-text"),huddleIcon("link"));
    toggle.ariaPressed = String(enabled);
    toggle.title = enabled ? "Send link only" : "Show link preview";
    if (enabled) {
      if (immediate) previews.get(key,true,{url});
      else timer = setTimeout(() => previews.get(key,true,{url}),300);
    }
  }
  function remember() {
    try {
      if (key && !enabled) sessionStorage.setItem(setting,url);
      else sessionStorage.removeItem(setting);
    } catch {}
  }
  toggle.onpointerdown = event => event.preventDefault();
  toggle.onclick = () => {
    stop();
    enabled = !enabled;
    remember();
    update(true);
  };
  field.addEventListener("paste", event => {
    pasted = webLinks(event.clipboardData?.getData("text/plain") || "").next().value?.key;
    setTimeout(() => { pasted = false; },0);
  },true);
  signal.addEventListener("abort",stop,{once:true});
  return {
    toggle,
    sync(value) {
      const next = webLinks(value).next().value?.key;
      if (url === next && (!pasted || pasted !== next)) return;
      stop();
      enabled = next === url ? enabled : next !== disabledUrl;
      url = next;
      disabledUrl = undefined;
      remember();
      update(!!pasted);
      pasted = false;
    },
    send() {
      if (!key || !enabled || previews.peek(key)?.value === null) return false;
      previews.get(key,false,{url});
      return key;
    },
  };
}

function anchor(link) {
  const a = el("a","message-url",link.label);
  a.href = link.href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

function showCard(a, link, data) {
  a.className = "web-preview";
  const info = el("span","web-preview-info",el("small","",link.domain),el("strong","",data.title));
  if (data.description) info.append(el("span","",data.description));
  a.replaceChildren(info);
  if (data.image) a.prepend(Object.assign(el("img",""),{alt:"",src:data.image}));
}

export function cachedLinkTitle(message) {
  return message.linkPreview && previews.peek(message.linkPreview)?.value?.preview?.title;
}

export function messageLinks(thread, signal, onPreview) {
  const observer = new IntersectionObserver(entries => {
    for (const {target,isIntersecting} of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      if (target.isConnected) target.loadPreview();
    }
  },{root:thread,rootMargin:"160px"});
  signal.addEventListener("abort",() => observer.disconnect(),{once:true});
  function render(bubble, message, links) {
    const first = links[0];
    let offset = 0;
    for (const link of links) {
      const a = anchor(link);
      bubble.append(message.body.slice(offset,link.index),a);
      offset = link.index + link.label.length;
      if (first !== link || !message.linkPreview) continue;
      const cached = previews.peek(message.linkPreview);
      const matches = data => data?.preview && (!data.url || data.url === link.key);
      if (matches(cached?.value)) showCard(a,link,cached.value.preview);
      if (cached?.value !== undefined) continue;
      const tag = el("span","remix-tag preview-loading","Loading preview");
      tag.setAttribute("role","status");
      bubble.append(tag);
      a.loadPreview = async () => {
        // Other members see a pending tag until the save completes and
        // membership refresh replaces this row. Bound the wait if offline.
        if (!cached && message.previewPending) {
          await new Promise(resolve => setTimeout(resolve,13000));
          if (!a.isConnected || signal.aborted) return;
        }
        const data = await previews.get(message.linkPreview,false,{message}).ready;
        if (!a.isConnected || signal.aborted) return;
        const follow = thread.scrollHeight - thread.scrollTop - thread.clientHeight <= 2;
        const above = !follow && a.getBoundingClientRect().bottom < thread.getBoundingClientRect().top;
        const height = above && thread.scrollHeight;
        tag.remove();
        if (matches(data)) {
          showCard(a,link,data.preview);
          onPreview?.(message);
          fadeIn(a);
        }
        if (follow) thread.scrollTop = thread.scrollHeight;
        else if (above) thread.scrollTop += thread.scrollHeight - height;
      };
      observer.observe(a);
    }
    bubble.append(message.body.slice(offset));
  }
  return { render, reset:() => observer.disconnect() };
}
