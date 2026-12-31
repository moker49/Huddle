import { previewStore, webLinks } from "../features/messages/webLinks.js";
import { pb } from "../services/pocketbase.js";
import { el, huddleIcon } from "./ui.js";
import { fadeIn } from "./motion.js";

const previews = previewStore(async (url, signal) => {
  const { preview } = await pb.send("/api/link-preview", {
    method:"POST", body:{url}, signal:AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  if (preview?.image) {
    const image = new Image();
    image.src = preview.image;
    try { await image.decode(); }
    catch { delete preview.image; }
  }
  return preview;
});

export function composerPreview(field, signal, draftId) {
  const toggle = el("button","tool preview-toggle");
  toggle.type = "button";
  toggle.hidden = true;
  toggle.ariaLabel = "Link preview";
  let key, enabled, timer, pasted;
  const setting = "huddle:link-only:" + draftId;
  let disabledUrl;
  try { disabledUrl = sessionStorage.getItem(setting); } catch {}
  function stop() {
    clearTimeout(timer);
    previews.cancel(key);
  }
  function update(immediate) {
    toggle.hidden = !key;
    field.classList.toggle("has-link",!!key);
    if (!key) return;
    if (!toggle.childElementCount) toggle.append(huddleIcon("card-text"),huddleIcon("link"));
    toggle.ariaPressed = String(enabled);
    toggle.title = enabled ? "Send link only" : "Show link preview";
    if (enabled) {
      if (immediate) previews.get(key,true);
      else timer = setTimeout(() => previews.get(key,true),300);
    }
  }
  function remember() {
    try {
      if (key && !enabled) sessionStorage.setItem(setting,key);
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
  field.addEventListener("paste", () => {
    pasted = true;
    setTimeout(() => { pasted = false; },0);
  },true);
  signal.addEventListener("abort",stop,{once:true});
  return {
    toggle,
    sync(value) {
      const next = webLinks(value).next().value?.key;
      if (key === next) return;
      stop();
      key = next;
      enabled = key !== disabledUrl;
      disabledUrl = undefined;
      remember();
      update(pasted);
    },
    send() {
      if (!key || !enabled) return false;
      previews.get(key);
      return true;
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

export function messageLinks(thread, signal) {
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
      const cached = previews.peek(link.key);
      if (cached?.value) showCard(a,link,cached.value);
      if (cached?.value !== undefined) continue;
      const tag = el("span","remix-tag preview-loading","Loading preview");
      tag.setAttribute("role","status");
      bubble.append(tag);
      a.loadPreview = async () => {
        const data = await previews.get(link.key).ready;
        if (!a.isConnected || signal.aborted) return;
        const follow = thread.scrollHeight - thread.scrollTop - thread.clientHeight <= 2;
        const above = !follow && a.getBoundingClientRect().bottom < thread.getBoundingClientRect().top;
        const height = above && thread.scrollHeight;
        tag.remove();
        if (data) {
          showCard(a,link,data);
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
