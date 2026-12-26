import { pb } from "../services/pocketbase.js";
import { app, el, icon, tool, report, dismissOnBackdrop } from "./ui.js";

const formats = /\.(jpe?g|png|gif|webp|heic|heif|avif|mov|mp4|m4v|webm)$/i;
export function chooseMedia(topic, selected, redraw, signal) {
  const picker = el("input", "");
  picker.type = "file";
  picker.accept = "image/*,video/*";
  picker.multiple = true;
  picker.onchange = () => {
    if (signal.aborted) return;
    const files = Array.from(picker.files);
    if (files.length + [...selected.values()].filter(t => t.type !== "huddle").length > 10)
      return report(Error("Choose up to 10 photos or videos per message."));
    for (const file of files) {
      const video = /\.(mp4|m4v|mov|webm)$/i.test(file.name);
      const limit = video ? 250 : 10;
      if (!formats.test(file.name) || file.size > limit * 1048576 || !file.size) {
        report(Error(file.name + ": choose a supported photo up to 10 MB or video up to 250 MB."));
        continue;
      }
      const key = crypto.randomUUID();
      const url = URL.createObjectURL(file);
      const item = { type: video ? "video" : "photo", key, url, name: file.name };
      selected.set(key, item);
      let xhr;
      item.dispose = () => {
        xhr?.abort();
        if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
        URL.revokeObjectURL(url);
        signal.removeEventListener("abort", item.dispose);
      };
      signal.addEventListener("abort", item.dispose, { once: true });
      item.start = async () => {
        item.error = "";
        item.progress = "Preparing";
        redraw();
        const thumb = await thumbnail(url, video).catch(() => null);
        if (signal.aborted || !selected.has(key)) return;
        if (thumb && !item.thumbUrl) {
          item.thumbUrl = URL.createObjectURL(thumb);
          redraw();
        }
        const form = new FormData();
        form.append("original", file);
        if (thumb) form.append("preview", thumb, "preview.jpg");
        xhr = new XMLHttpRequest();
        xhr.open("POST", pb.buildURL("/api/media/" + topic));
        xhr.setRequestHeader("Authorization", pb.authStore.token);
        xhr.responseType = "json";
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            item.progress = Math.floor(100 * e.loaded / e.total) + "%";
            item.label.textContent = item.progress;
          }
        };
        xhr.onloadend = () => {
          if (signal.aborted || !selected.has(key)) return;
          if (xhr.status === 200 && xhr.response?.id) Object.assign(item, xhr.response);
          else item.error = xhr.response?.message || "Upload failed";
          redraw();
        };
        xhr.send(form);
      };
      item.start().catch(report);
    }
  };
  picker.click();
}

async function thumbnail(url, video) {
  const source = document.createElement(video ? "video" : "img");
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(reject, 8000);
      source[video ? "onloadeddata" : "onload"] = () => { clearTimeout(timer); resolve(); };
      source.onerror = () => { clearTimeout(timer); reject(); };
      if (video) { source.muted = true; source.playsInline = true; }
      source.src = url;
    });
    const width = source.videoWidth || source.naturalWidth;
    const height = source.videoHeight || source.naturalHeight;
    const ratio = Math.min(1, 720 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.82));
    return blob?.size <= 524288 ? blob : null;
  } finally {
    source.removeAttribute("src");
    if (video) source.load();
  }
}

export function mediaChip(item, remove) {
  const chip = el("div", "media-chip");
  if (item.type === "video" && !item.thumbUrl) chip.append(icon("video"));
  else chip.append(Object.assign(el("img", ""), { src: item.thumbUrl || item.url, alt: "" }));
  if (item.error) {
    const retry = tool("Retry " + item.name, "refresh", item.start);
    retry.title = item.error;
    chip.append(retry);
  } else if (!item.id) {
    item.label = el("small", "", item.progress);
    chip.append(item.label);
  }
  chip.append(remove);
  return chip;
}

let token, until, account;
const recentPreviews = new Map();
pb.authStore.onChange(() => recentPreviews.clear());
async function fileUrl(item, name, download = false) {
  if (account !== pb.authStore.token || Date.now() >= until || !token) {
    account = pb.authStore.token;
    recentPreviews.clear();
    until = Date.now() + 60000;
    token = pb.files.getToken().catch(error => { token = undefined; throw error; });
  }
  return pb.files.getURL({ collectionName: "media", id: item.id }, name,
    { token: await token, ...(download ? { download: 1 } : {}) });
}

export function observeMedia(thread) {
  const observer = new IntersectionObserver((entries) => {
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting || !target.isConnected) continue;
      observer.unobserve(target);
      target.loadPreview();
    }
  }, {root: thread, rootMargin: "500px"});
  return observer;
}

export function mediaCard(item, observer) {
  const label = item.type === "video" ? "Video" : "Photo";
  if (item.expired) return el("small", "expired-media", label + " expired");
  const card = el("button", "media-card");
  card.ariaLabel = "Open " + label;
  card.onclick = () => view(item).catch(report);
  const preview = item.preview || (item.type === "photo" && item.original);
  const key = item.id + "/" + preview;
  // A CSS animation would restart when the thread reattaches this card.
  function reveal() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const child of card.children) {
      child.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 190, easing: "ease-out" });
    }
  }
  const showFallback = () => {
    recentPreviews.delete(key);
    card.replaceChildren(icon(item.type === "video" ? "play-circle" : "image-off-outline"));
    reveal();
  };
  if (preview) {
    const img = el("img", "");
    img.alt = "";
    const cached = Date.now() < until && recentPreviews.get(key);
    img.onload = () => {
      if (account === pb.authStore.token && card.isConnected) {
        recentPreviews.delete(key);
        recentPreviews.set(key, img.src);
        if (recentPreviews.size > 32) recentPreviews.delete(recentPreviews.keys().next().value);
      }
      card.replaceChildren(img);
      if (item.type === "video") card.append(icon("play-circle"));
      if (!cached) reveal();
    };
    img.onerror = showFallback;
    if (cached) img.src = cached;
    else {
      card.loadPreview = () => fileUrl(item, preview).then(url => { img.src = url; }).catch(showFallback);
      observer.observe(card);
    }
  } else showFallback();
  return card;
}

async function view(item) {
  const video = item.type === "video";
  const media = el(video ? "video" : "img", "");
  if (video) { media.controls = true; media.playsInline = true; media.autoplay = true; }
  else media.alt = "Photo";
  const download = tool("Download", "download", async () => {
    const link = el("a", "");
    link.href = await fileUrl(item, item.original, true);
    link.download = item.original;
    link.click();
  });
  const dialog = el("dialog", "media-viewer",
    el("div", "row", download, tool("Close", "close", () => dialog.close())), media);
  dialog.ariaLabel = video ? "Video" : "Photo";
  let started = Date.now();
  media.onerror = async () => {
    if (video && dialog.open && Date.now() - started >= 60000) {
      started = Date.now();
      const position = media.currentTime;
      try {
        const url = await fileUrl(item, item.original);
        if (!dialog.open) return;
        media.src = url;
        media.currentTime = position;
        return;
      } catch { /* Keep download available. */ }
    }
    if (dialog.open) media.replaceWith(el("p", "", "Preview unavailable. Try downloading the file."));
  };
  dialog.onclose = () => {
    if (video) { media.pause(); media.removeAttribute("src"); media.load(); }
    dialog.remove();
  };
  dismissOnBackdrop(dialog);
  app.append(dialog);
  dialog.showModal();
  try {
    const url = await fileUrl(item, item.original);
    if (dialog.open) media.src = url;
  } catch (error) { dialog.close(); throw error; }
}
