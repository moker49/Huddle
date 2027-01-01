import { nativeDownloads, downloadCanvas, downloadUrl } from "./native.js";
import { pb } from "../services/pocketbase.js";
import { gifMediaUrl } from "../services/giphy.js";
import { mediaLimitError } from "../features/messages/mediaLimits.js";
import { app, el, huddleIcon, icon, tool, report, toast } from "./ui.js";
import { encodePreviewTiers, previewName } from "./previewTiers.js";
import { createThumbnailCache } from "./thumbnailCache.js";
import { allowsPrefetch } from "./chatPrefetch.js";
import { fadeIn, revealMedia } from "./motion.js";

const formats = /\.(jpe?g|png|gif|webp|heic|heif|avif|mov|mp4|m4v|webm)$/i;
// Keep multiple picker selections from preparing and sending large files in parallel.
let uploadQueue = Promise.resolve();
export function chooseMedia(topic, selected, redraw, signal, asFile = false) {
  const picker = el("input", "");
  picker.type = "file";
  picker.accept = asFile ? "*/*" : "image/*,video/*";
  picker.multiple = true;
  picker.onchange = () => addMedia(Array.from(picker.files), topic, selected, redraw, signal, asFile);
  picker.click();
}

export function addMedia(files, topic, selected, redraw, signal, asFile = false, strokes) {
  if (signal.aborted) return;
  const limitError = mediaLimitError(selected, files);
  if (limitError) return toast(limitError);
  for (const file of files) {
    const documentFile = asFile || !formats.test(file.name);
    const video = !documentFile && /\.(mp4|m4v|mov|webm)$/i.test(file.name);
    if (!file.size) {
      toast("Choose a file that isn’t empty.");
      continue;
    }
    if (!documentFile && !video && file.size > 10 * 1048576) {
      toast("That photo is too large. Choose a photo up to 10 MB.");
      continue;
    }
    const key = crypto.randomUUID();
    const item = { type: documentFile ? "file" : video ? "video" : "photo", key, url: documentFile ? undefined : URL.createObjectURL(file), name: file.name, size: file.size };
    selected.set(key, item);
    let xhr, timer, prepared, reader;
    const controller = new AbortController();
    const active = () => !controller.signal.aborted && selected.has(key);
    item.dispose = () => {
      if (controller.signal.aborted) return;
      controller.abort();
      clearTimeout(timer);
      reader?.abort();
      xhr?.abort();
      prepared = undefined;
      if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
      if (item.url) URL.revokeObjectURL(item.url);
      signal.removeEventListener("abort", item.dispose);
      window.removeEventListener("pagehide", onHide);
    };
    function onHide(event) {
      if (!event.persisted) item.dispose();
    }
    window.addEventListener("pagehide", onHide);
    signal.addEventListener("abort", item.dispose, { once: true });
    item.start = () => {
      item.error = "";
      item.progress = "Queued";
      redraw();
      uploadQueue = uploadQueue.then(sendFile).catch(report);
    };
    async function sendFile() {
      if (!active()) return;
      item.progress = "Preparing";
      redraw();
      try {
        if (documentFile) prepared = { original: file };
        if (!prepared) {
          // Read small videos once so seeking and uploading don't compete for a mobile picker file.
          let original = file;
          if (video && file.size <= 16 * 1048576) {
            const bytes = await new Promise((resolve, reject) => {
              reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = () => reject(reader.error);
              reader.onabort = () => reject(controller.signal.reason);
              reader.readAsArrayBuffer(file);
            }).finally(() => { reader = undefined; });
            if (!active()) return;
            original = new Blob([bytes], { type: file.type });
            URL.revokeObjectURL(item.url);
            item.url = URL.createObjectURL(original);
          }
          const metadata = await thumbnail(item.url, video, controller.signal, file).catch(() => ({}));
          if (!active()) return;
          prepared = { original, ...metadata };
          if (metadata.thumb) item.thumbUrl = URL.createObjectURL(metadata.thumb);
        }
        Object.assign(item, await upload());
        if (active() && item.instant) {
          const photo = !video && prepared.original;
          seedPreviews(item,prepared.thumb || photo,prepared.detail || photo).catch(() => {});
        }
      } catch (error) {
        if (!active()) return;
        item.error = error.message;
        if (item.tooLarge) toast(item.error);
        else report(error);
      }
      if (active()) redraw();
    }
    function upload() {
      return new Promise((resolve, reject) => {
        const { original, thumb, width, height, duration } = prepared;
        item.progress = "0%";
        redraw();
        const form = new FormData();
        form.append("original", original, file.name);
        if (strokes) form.append("strokes", strokes);
        if (documentFile) {
          form.append("kind", "file");
          form.append("displayName", file.name);
        }
        if (width && height) { form.append("width", width); form.append("height", height); }
        if (duration) form.append("duration", duration);
        if (prepared.instant) form.append("instant",prepared.instant);
        if (thumb) form.append("preview",thumb,previewName(thumb));
        if (prepared.detail) form.append("detail",prepared.detail,previewName(prepared.detail));
        const request = xhr = new XMLHttpRequest();
        request.open("POST", pb.buildURL("/api/media/" + topic));
        request.setRequestHeader("Authorization", pb.authStore.token);
        request.responseType = "json";
        let saving = false, loaded = 0;
        function watch() {
          clearTimeout(timer);
          timer = setTimeout(() => {
            const error = Error(saving ? "Server did not confirm the upload. Tap retry." : "Upload stalled. Tap retry.");
            reject(error);
            request.abort();
          }, saving ? 90000 : 20000);
        }
        function progress(label) {
          item.progress = label;
          if (item.label) item.label.textContent = item.progress;
          else redraw();
          watch();
        }
        request.upload.onprogress = e => {
          if (e.loaded <= loaded || saving) return;
          loaded = e.loaded;
          progress(e.lengthComputable ? Math.floor(100 * loaded / e.total) + "%" : "Uploading");
        };
        request.upload.onload = () => { saving = true; progress("Saving"); };
        request.onloadend = () => {
          clearTimeout(timer);
          if (request.status === 200 && request.response?.id) resolve(request.response);
          else if (request.status === 413) {
            item.tooLarge = true;
            reject(Error("File too large. 250MB limit."));
          } else {
            const error = Error(request.response?.message || (request.status
              ? "Upload failed (HTTP " + request.status + "). Tap retry."
              : "Upload interrupted. Tap retry."));
            reject(error);
          }
        };
        request.send(form);
        watch();
      });
    }
    item.start();
  }
}

async function seekPreview(video, time, signal) {
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      video.onseeked = video.onerror = null;
      if (signal.aborted) reject(signal.reason);
      else resolve();
    };
    const timer = setTimeout(finish, 2000);
    signal.addEventListener("abort", finish);
    video.onseeked = video.onerror = finish;
    video.currentTime = time;
  });
}

async function thumbnail(url, video, signal, file) {
  const source = document.createElement(video ? "video" : "img");
  try {
    await new Promise((resolve, reject) => {
      const ready = video ? "onloadeddata" : "onload";
      const finish = (event) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", finish);
        source[ready] = source.onerror = null;
        if (event && "on" + event.type === ready) resolve();
        else reject();
      };
      const timer = setTimeout(finish, 8000);
      signal.addEventListener("abort", finish);
      source[ready] = source.onerror = finish;
      if (video) { source.muted = true; source.playsInline = true; source.preload = "auto"; }
      source.src = url;
    });
    const width = source.videoWidth || source.naturalWidth;
    const height = source.videoHeight || source.naturalHeight;
    const ratio = Math.min(1, 1080 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    const context = canvas.getContext("2d");
    const canSeek = video && Number.isFinite(source.duration) && source.duration > 0;
    if (canSeek) await seekPreview(source, Math.min(1, source.duration * 0.2), signal);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    if (canSeek) {
      // A dark opening can last longer than a second. Try a frame midway through.
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let bright = 0;
      for (let i = 0; i < pixels.length; i += 64) {
        if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 30) bright++;
      }
      if (bright < pixels.length / 64 * 0.02) {
        await seekPreview(source, source.duration / 2, signal);
        context.drawImage(source, 0, 0, canvas.width, canvas.height);
      }
    }
    const tiers = await encodePreviewTiers(canvas, !video && ratio === 1 ? file : undefined);
    return {width,height,duration:video ? source.duration : 0,...tiers};
  } finally {
    source.removeAttribute("src");
    if (video) source.load();
  }
}

export function mediaChip(item, remove) {
  const chip = item.type === "file"
    ? el("div", "row attachment-chip file-chip", huddleIcon("file-document"), el("span", "", item.name))
    : el("div", "media-chip");
  if (item.type === "file") chip.title = item.name;
  else if (item.type === "video" && !item.thumbUrl) chip.append(icon("videocam"));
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
const thumbnails = createThumbnailCache({maxEntries:192,maxBytes:12*1024*1024});
const details = createThumbnailCache({maxEntries:16,maxBytes:3*1024*1024});
const instantImages = new Map();
const recentOriginals = new Map();
let owner = pb.authStore.record?.id;
pb.authStore.onChange(() => {
  const next = pb.authStore.record?.id;
  if (!next || owner !== next) {
    thumbnails.clear();
    details.clear();
    instantImages.clear();
  }
  owner = next;
  recentOriginals.clear();
});
export async function fileUrl(item, name, download = false) {
  if (item.type === "giphy") return gifMediaUrl(item, matchMedia("(prefers-reduced-motion: reduce)").matches ? "poster" : "original");
  if (account !== pb.authStore.token || Date.now() >= until || !token) {
    account = pb.authStore.token;
    recentOriginals.clear();
    until = Date.now() + 60000;
    token = pb.files.getToken().catch(error => { token = undefined; throw error; });
  }
  return pb.files.getURL({ collectionName: "media", id: item.id }, name,
    { token: await token, ...(download ? { download: 1 } : {}) });
}

export function observeMedia(thread) {
  // Both observers can queue an entry for the same card in one frame.
  const waiting = new WeakSet();
  const foreground = new Set();
  function track(task) {
    if (!task) return;
    foreground.add(task);
    const done = () => foreground.delete(task);
    task.then(done,done);
  }
  function load(entries, background) {
    for (const { target, isIntersecting, boundingClientRect } of entries) {
      if (!isIntersecting || !target.isConnected || !waiting.has(target)) continue;
      if (background && (!allowsPrefetch() ||
          (boundingClientRect.bottom > 0 && boundingClientRect.top < window.innerHeight))) continue;
      // A warm fetch further ahead must not cancel the near-viewport upgrade.
      if (background && target.progressive) ahead.unobserve(target);
      else unobserve(target);
      const task = target.loadPreview(background);
      if (!background) track(task);
    }
  }
  const near = new IntersectionObserver(entries => load(entries, false), { root: thread, rootMargin: "500px" });
  const ahead = new IntersectionObserver(entries => load(entries, true), {
    root: thread, rootMargin: (2 * window.innerHeight) + "px 0px",
  });
  function unobserve(card) {
    waiting.delete(card);
    near.unobserve(card);
    ahead.unobserve(card);
  }
  return {
    observe(card, thumbnail) {
      waiting.add(card);
      near.observe(card);
      if (thumbnail) ahead.observe(card);
    },
    unobserve,
    track,
    async initialPreviews() {
      // Let the first intersection pass run after positioning at the unread
      // divider or bottom. Snapshot it so later scrolling doesn't starve warmup.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      load(near.takeRecords(),false);
      await Promise.allSettled(foreground);
    },
    disconnect() { near.disconnect(); ahead.disconnect(); },
  };
}

export function rememberSticker(id) {
  try { sessionStorage.setItem("huddle:sticker:" + id, "1"); }
  catch { /* Storage can be disabled. */ }
}

function stickerCandidate(item) {
  return item.type === "photo" && /\.(png|webp)$/i.test(item.original) &&
    Math.max(item.width, item.height) <= 1024;
}

export function isSticker(item, img) {
  try {
    if (sessionStorage.getItem("huddle:sticker:" + item.id) === "1") return true;
  } catch { /* Storage can be disabled. */ }
  if (!img || !stickerCandidate(item) || !hasTransparentBackground(img)) return false;
  rememberSticker(item.id);
  return true;
}

// Keyboard images are stored as photos. Check a small sample of the original
// for transparent pixels, which are discarded by the JPEG thumbnail.
function hasTransparentBackground(img) {
  const sample = document.createElement("canvas");
  sample.width = sample.height = 16;
  const context = sample.getContext("2d");
  try {
    context.drawImage(img, 0, 0, 16, 16);
    const pixels = context.getImageData(0, 0, 16, 16).data;
    let clear = 0;
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i] < 32 && ++clear >= 12) return true;
    }
  } catch { /* Cross-origin images can still display as ordinary photos. */ }
  return false;
}

function previewFile(item, knownSticker) {
  const animate = /\.(gif|webp)$/i.test(item.original) && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  return animate || knownSticker || stickerCandidate(item) ? item.original : item.preview || (item.type === "photo" && item.original);
}

function thumbnailKey(item) {
  return item.type === "giphy" ? "giphy/" + item.id : item.id + "/" + item.preview;
}

export function cachedThumbnail(item) {
  if (!item.expired) return details.get(thumbnailKey(item))?.image || thumbnails.get(thumbnailKey(item))?.image;
}

export function loadThumbnail(item, background, current = () => true, high = false) {
  const key = thumbnailKey(item);
  const user = owner;
  return (high ? details : thumbnails).load(key, async () => {
    if (!current() || user !== owner) return;
    const url = item.type === "giphy" ? gifMediaUrl(item, "poster") : await fileUrl(item, high ? item.detail : item.preview);
    if (!current() || user !== owner) return;
    const response = await fetch(url, {
      credentials: "omit", referrerPolicy: "no-referrer",
      priority: background ? "low" : "auto",
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw Error("Thumbnail unavailable.");
    return response.blob();
  });
}

function seedPreviews(item,warm,high) {
  const key = thumbnailKey(item);
  return Promise.all([
    thumbnails.load(key,() => warm),
    high && item.detail !== item.preview && details.load(key,() => high),
  ]);
}

export function replaceRemixPreview(previous, next, encoded) {
  if (previous) {
    thumbnails.remove(thumbnailKey(previous));
    details.remove(thumbnailKey(previous));
    instantImages.delete(previous.id);
  }
  if (next && encoded) return seedPreviews(next,encoded.warm || encoded.blob,encoded.blob);
}

// The tiny data URL came with the chat. Decode it without another request.
export function prepareInstant(item) {
  if (!item.instant || item.expired) return;
  const saved = instantImages.get(item.id);
  if (saved) return saved;
  const image = new Image();
  image.src = item.instant;
  image.decode().catch(() => {});
  if (instantImages.size >= 256) instantImages.delete(instantImages.keys().next().value);
  instantImages.set(item.id,image);
  return image;
}

export function progressivePreview(item,card,observer,onImage) {
  const key = thumbnailKey(item);
  const separate = item.detail && item.detail !== item.preview;
  const user = owner;
  const stack = el("span","preview-stack");
  card.prepend(stack);
  let rank = -1;
  function display(source,level) {
    if (!source || level <= rank || user !== owner) return;
    rank = level;
    const image = source.cloneNode();
    image.alt = "";
    image.className = level ? "preview-tier" : "preview-tier instant";
    revealMedia(item,stack,image);
    if (onImage) {
      if (source.naturalWidth) onImage(source);
      else source.decode().then(() => { if (rank === level) onImage(source); }).catch(() => {});
    }
  }
  const best = details.get(key);
  const cached = best || thumbnails.get(key);
  if (cached) display(cached.image,best ? 2 : 1);
  else display(prepareInstant(item),0);
  if (rank === 2 || (rank === 1 && !separate)) return;
  card.progressive = true;
  card.loadPreview = background => {
    const current = () => user === owner && card.isConnected;
    async function load(high) {
      try {
        let entry = await loadThumbnail(item,background,current,high);
        // The home screen may have cancelled a shared request before it started.
        if (!entry && !background && current()) entry = await loadThumbnail(item,false,current,high);
        if (entry && current()) display(entry.image,high ? 2 : 1);
      } catch { /* Keep the best available tier on failure. */ }
    }
    return Promise.all([rank < 1 && load(false), !background && separate && rank < 2 && load(true)]);
  };
  observer.observe(card,rank < 1);
}

export async function prefetchThumbnail(item, current) {
  if (item.expired || (item.type !== "giphy" && (!item.preview || (!item.instant && item.preview === item.original)))) return;
  await loadThumbnail(item, true, current);
}

export function mediaCard(item, observer) {
  const label = item.type === "video" ? "Video" : "Photo";
  if (item.expired) return el("small", "expired-media", label + " expired");
  const card = el("button", "media-card");
  card.ariaLabel = "Open " + label;
  function styleSticker() {
    card.classList.add("sticker");
    card.ariaLabel = "Open sticker";
  }
  const knownSticker = isSticker(item);
  if (knownSticker) styleSticker();
  setRatio(card, item.width, item.height);
  if (!item.width || !item.height) {
    // Older uploads predate the dimensions stored in message metadata.
    try {
      const ratio = Number(localStorage.getItem("huddle:ratio:" + item.id));
      if (ratio > 0 && Number.isFinite(ratio)) card.style.setProperty("--ratio", ratio);
    } catch { /* Storage can be disabled. */ }
  }

  if (item.instant) {
    progressivePreview(item,card,observer,image => {
      if (!knownSticker && isSticker(item,image)) styleSticker();
    });
    if (item.type === "video") card.append(icon("play_circle"));
    revealDuration();
    return card;
  }
  const preview = previewFile(item, knownSticker);
  const key = item.id + "/" + preview;
  // A CSS animation would restart when the thread reattaches this card.
  function revealDuration() {
    if (item.type === "video" && item.duration) {
      card.append(el("span", "media-duration", videoDuration(item.duration)));
    }
  }
  function reveal() {
    revealDuration();
    if (!cached && card.querySelector("img")) {
      for (const child of card.children) fadeIn(child, "--media-fade-duration");
    }
  }
  const thumbnail = preview && preview === item.preview && preview !== item.original;
  const saved = cachedThumbnail(item);
  const original = !thumbnail && Date.now() < until && recentOriginals.get(key);
  const cached = saved || original;
  const showFallback = () => {
    recentOriginals.delete(key);
    if (saved) return;
    card.replaceChildren(icon(item.type === "video" ? "play_circle" : "broken_image"));
    reveal();
  };
  if (preview) {
    function display(img) {
      img.alt = "";
      if (!thumbnail && account === pb.authStore.token && card.isConnected) {
        recentOriginals.set(key, img.src);
        if (recentOriginals.size > 32) recentOriginals.delete(recentOriginals.keys().next().value);
      }
      if (!knownSticker && isSticker(item, img)) styleSticker();
      card.replaceChildren(img);
      if ((!item.width || !item.height) && img.naturalWidth && img.naturalHeight) {
        setRatio(card, img.naturalWidth, img.naturalHeight);
        try { localStorage.setItem("huddle:ratio:" + item.id, String(img.naturalWidth / img.naturalHeight)); }
        catch { /* Use this preview's dimensions in memory. */ }
      }
      if (item.type === "video") card.append(icon("play_circle"));
      reveal();
    }
    function showUrl(url, background) {
      const img = new Image();
      if (background) img.fetchPriority = "low";
      img.onload = () => display(img);
      img.onerror = showFallback;
      img.src = url;
    }
    if (saved) {
      if (thumbnail) {
        display(saved.cloneNode());
        return card;
      }
      // Keep a still in place until the original supplies animation or transparency.
      card.append(saved.cloneNode());
    }
    if (original) showUrl(original);
    else {
      const user = owner;
      card.loadPreview = async background => {
        if (thumbnail) {
          const entry = await loadThumbnail(item, background).catch(() => null);
          if (entry) return display(entry.image.cloneNode());
        }
        // Also supports servers that allow display but block cross-origin fetch.
        if (user !== owner) return;
        try { showUrl(await fileUrl(item, preview), background); }
        catch { showFallback(); }
      };
      observer.observe(card, thumbnail);
    }
  } else showFallback();
  return card;
}

export function videoDuration(seconds) {
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2,"0");
}

function setRatio(card, width, height) {
  if (!width || !height) return;
  card.style.setProperty("--ratio", width / height);
}

export function fileSizeLabel(bytes) {
  const scale = bytes >= 1048576 ? 2 : bytes >= 1024 ? 1 : 0;
  return (bytes / 1024 ** scale).toLocaleString(undefined, { maximumFractionDigits: 1 }) + [" B", " KB", " MB"][scale];
}

export async function downloadFile(item) {
  const url = await fileUrl(item, item.original, true);
  return saveUrl(url,item.name || item.original);
}

async function saveUrl(url,name) {
  if (nativeDownloads) {
    await downloadUrl(url,name);
    toast("Download started");
    return;
  }
  const link = el("a","");
  link.href = url;
  link.download = name;
  link.click();
}

export function mediaGallery(items) {
  const gallery = el("div", "media-gallery");
  gallery.dataset.count = items.length;
  // Finish larger galleries with complete rows of two or three.
  if (items.length >= 6) {
    const pairs = [0, 4, 2][items.length % 3];
    if (pairs) gallery.classList.add("last-" + pairs + "-wide");
  }
  return gallery;
}

export function bindMediaViewer(entry, attachments, signal) {
  const items = attachments.filter(item => item.type === "giphy");
  items.push(...attachments.filter(item => !item.expired && (item.type === "photo" || item.type === "video")));
  entry.addEventListener("click", event => {
    const card = event.target.closest(".media-card, .giphy-frame");
    if (!card || event.defaultPrevented) return;
    const cards = [...entry.querySelectorAll(".media-card, .giphy-frame")];
    viewMedia(items, cards.indexOf(card), signal, cards);
  });
}

export function viewComposition(canvas, signal) {
  if (!signal.aborted) viewMedia([{type:"canvas", canvas}], 0, signal, [canvas]);
}

export async function downloadAsset(item,signal) {
  if (item.type === "remix") item = {type:"canvas",canvas:await item.render()};
  if (signal.aborted) return;
  const link = el("a", "");
  if (item.type === "canvas") {
    const blob = await new Promise(resolve => item.canvas.toBlob(resolve));
    if (signal.aborted) return;
    if (!blob) throw Error("Couldn’t export the canvas.");
    if (nativeDownloads) {
      await downloadCanvas(blob);
      toast("Canvas saved to Downloads");
      return;
    }
    link.href = URL.createObjectURL(blob);
    link.download = "canvas.png";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    return;
  }
  if (item.type === "giphy") {
    const url = gifMediaUrl(item, "original");
    if (nativeDownloads) return saveUrl(url,item.id + ".gif");
    try {
      const response = await fetch(url, { signal, credentials: "omit", referrerPolicy: "no-referrer" });
      if (!response.ok) throw Error("GIF download failed.");
      const blobUrl = URL.createObjectURL(await response.blob());
      link.href = blobUrl;
      link.download = item.id + ".gif";
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    } catch {
      if (signal.aborted) return;
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    link.click();
    return;
  }
  await downloadFile(item);
}

export function viewMedia(items, index, signal, cards) {
  const stage = el("div", "media-stage");
  const counter = el("span", "grow");
  counter.ariaLive = "polite";
  const download = tool("Download", "download", () =>
    downloadAsset(items[index].type === "remix" ? {type:"canvas",canvas:media} : items[index],signal));
  const previous = tool("Previous", "chevron_left", () => show(index - 1));
  const next = tool("Next", "chevron_right", () => show(index + 1));
  const close = () => dialog.close();
  const dialog = el("dialog", "media-viewer", stage,
    el("div", "row viewer-controls", counter, download, tool("Close", "close", close)), previous, next);
  dialog.ariaLabel = "Media viewer";
  let media;
  const gestures = viewerGestures(stage, delta => show(index + delta), close);
  // Retain nearby originals only after the user has opened them.
  const photos = new Map();
  function loadPhoto(position) {
    if (photos.has(position)) return photos.get(position);
    const item = items[position];
    const img = new Image();
    img.alt = item.type === "giphy" ? "GIF" : "Photo";
    if (item.type === "giphy") img.referrerPolicy = "no-referrer";
    img.draggable = false;
    img.fetchPriority = position === index ? "high" : "low";
    const entry = { img, ready: false };
    photos.set(position, entry);
    const saved = item.instant && item.detail === item.original &&
      (item.preview === item.original ? thumbnails : details).get(thumbnailKey(item));
    entry.loading = (saved ? Promise.resolve(saved.url) : fileUrl(item, item.original)).then(async url => {
      if (photos.get(position) !== entry) return;
      img.src = url;
      await img.decode();
      entry.ready = true;
    }).catch(() => {
      if (photos.get(position) === entry) photos.delete(position);
    });
    return entry;
  }
  function trimPhotos(center) {
    for (const [position, entry] of photos) {
      if (Math.abs(position - center) <= 1) continue;
      photos.delete(position);
      entry.img.removeAttribute("src");
    }
  }
  function showPhoto(item) {
    const frame = el("div", "viewer-photo");
    media = frame;
    const original = loadPhoto(index);
    original.img.fetchPriority = "high";
    const thumb = cards[index].querySelector("img:last-of-type");
    const ratio = item.width && item.height ? item.width / item.height :
      item.ratio || thumb?.naturalWidth / thumb?.naturalHeight;
    if (ratio) frame.style.setProperty("--ratio", ratio);
    if (!original.ready && item.type === "giphy" && thumb) {
      frame.append(thumb.cloneNode());
    } else if (!original.ready && item.preview) {
      const preview = new Image();
      preview.alt = "";
      preview.draggable = false;
      preview.onerror = () => preview.remove();
      if (thumb && (!thumb.src.startsWith("blob:") || cachedThumbnail(item)?.src === thumb.src)) preview.src = thumb.src;
      else fileUrl(item, item.preview).then(url => {
        if (media === frame && !original.ready) preview.src = url;
      }).catch(() => preview.remove());
      frame.append(preview);
    }
    stage.replaceChildren(frame);
    gestures.reset();
    const reveal = () => {
      if (media !== frame || !dialog.open) return;
      if (!original.ready) {
        if (!frame.querySelector("img")?.naturalWidth)
          frame.replaceChildren(el("p", "", "Preview unavailable. Try downloading the file."));
        return;
      }
      const img = original.img;
      if (!ratio) frame.style.setProperty("--ratio", img.naturalWidth / img.naturalHeight);
      // Keep the reusable viewer image independent of this frame's animation.
      revealMedia(item,frame,frame.firstElementChild ? img.cloneNode() : img);
    };
    if (original.ready) reveal();
    else original.loading.then(reveal);
  }
  function stop() {
    if (media) {
      media.onerror = null;
      if (media.tagName === "VIDEO") {
        media.pause();
        media.removeAttribute("src");
        media.load();
      }
    }
    media = null;
  }
  function show(position) {
    if (position < 0 || position >= items.length) return;
    stop();
    index = position;
    trimPhotos(index);
    previous.hidden = index === 0;
    next.hidden = index === items.length - 1;
    counter.textContent = items.length > 1 ? (index + 1) + " / " + items.length : "";
    const item = items[index];
    download.disabled = false;
    if (item.type === "remix") {
      download.disabled = true;
      const frame = media = el("div","viewer-photo");
      frame.style.setProperty("--ratio",item.width/item.height || 1);
      const preview = cards[index].querySelector("img:last-of-type");
      frame.append(preview ? preview.cloneNode() : el("p","","Opening canvas…"));
      stage.replaceChildren(frame);
      gestures.reset();
      item.render().then(canvas => {
        if (media !== frame) return;
        media = canvas;
        canvas.className = "viewer-photo";
        canvas.style.setProperty("--ratio",canvas.width/canvas.height);
        stage.replaceChildren(canvas);
        download.disabled = false;
      }).catch(() => frame.replaceChildren(el("p","","Canvas unavailable.")));
      return;
    }
    if (item.type === "canvas") {
      const source = item.canvas;
      const frame = media = el("canvas", "viewer-photo");
      function sync() {
        download.disabled = !source.dataset.ready;
        frame.width = source.width;
        frame.height = source.height;
        frame.style.setProperty("--ratio", source.width / source.height);
        frame.getContext("2d").drawImage(source, 0, 0);
      }
      sync();
      source.addEventListener("paint", sync);
      dialog.addEventListener("close", () => source.removeEventListener("paint", sync), {once:true});
      stage.replaceChildren(frame);
      gestures.reset();
      return;
    }
    if (item.type === "photo" || item.type === "giphy") return showPhoto(item);
    const node = el("video", "");
    media = node;
    node.controls = true;
    node.playsInline = true;
    node.preload = "metadata";
    const poster = cards[index].querySelector("img:last-of-type")?.src;
    if (poster && (!poster.startsWith("blob:") || cachedThumbnail(item)?.src === poster)) node.poster = poster;
    else if (item.preview) {
      fileUrl(item, item.preview).then(url => {
        if (media === node) node.poster = url;
      }).catch(() => {});
    }
    stage.replaceChildren(node);
    gestures.reset();
    let started = Date.now();
    const failed = () => {
      if (media === node) node.replaceWith(el("p", "", "Preview unavailable. Try downloading the file."));
    };
    node.onerror = async () => {
      if (Date.now() - started < 60000) return failed();
      const time = node.currentTime;
      const resume = !node.paused;
      started = Date.now();
      try {
        const url = await fileUrl(item, item.original);
        if (media !== node) return;
        node.src = url;
        node.currentTime = time;
        if (resume) node.play().catch(() => {});
      } catch { failed(); }
    };
    fileUrl(item, item.original).then(url => {
      if (media === node) node.src = url;
    }).catch(failed);
  }
  dialog.onkeydown = event => {
    if (event.target.tagName === "VIDEO") return;
    if (event.key === "ArrowRight") show(index + 1);
    if (event.key === "ArrowLeft") show(index - 1);
  };
  dialog.onclose = () => {
    signal.removeEventListener("abort", close);
    stop();
    trimPhotos(Infinity);
    dialog.remove();
  };
  signal.addEventListener("abort", close, { once: true });
  app.append(dialog);
  dialog.showModal();
  show(index);
  return dialog;
}

function viewerGestures(stage, move, close) {
  let zoom, x, y, start, pinch;
  const pointers = new Map();
  const clamp = (value, max) => Math.max(-max, Math.min(max, value));
  function transform() {
    const image = stage.querySelector(".viewer-photo");
    if (!image) return;
    x = clamp(x, Math.max(0, (image.offsetWidth * zoom - stage.clientWidth) / 2));
    y = clamp(y, Math.max(0, (image.offsetHeight * zoom - stage.clientHeight) / 2));
    image.style.transform = "translate(" + x + "px," + y + "px) scale(" + zoom + ")";
  }
  function reset() {
    pointers.clear();
    start = pinch = null;
    zoom = 1;
    x = y = 0;
    transform();
  }
  function pair() {
    const [a,b] = pointers.values();
    return { x: (a.x + b.x - stage.clientWidth) / 2, y: (a.y + b.y - stage.clientHeight) / 2,
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  }
  stage.onwheel = e => {
    if (!stage.querySelector(".viewer-photo")) return;
    e.preventDefault();
    zoom = Math.max(1, Math.min(5, zoom * Math.exp(-e.deltaY * 0.005)));
    transform();
  };
  stage.onpointerdown = e => {
    if (e.button !== 0) return;
    if (e.target.tagName === "VIDEO" && e.clientY > e.target.getBoundingClientRect().bottom - 56) return;
    pointers.set(e.pointerId, { x:e.clientX, y:e.clientY });
    if (e.target.tagName !== "VIDEO") e.target.setPointerCapture(e.pointerId);
    if (pointers.size === 1) start = { backdrop:e.target === stage, x:e.clientX, y:e.clientY, panX:x, panY:y };
    else {
      start = null;
      if (pointers.size === 2 && stage.querySelector(".viewer-photo")) pinch = { ...pair(), zoom, panX:x, panY:y };
    }
  };
  stage.onpointermove = e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x:e.clientX, y:e.clientY });
    if (pinch && pointers.size === 2) {
      const current = pair();
      zoom = Math.max(1, Math.min(5, pinch.zoom * current.distance / pinch.distance));
      x = current.x - (pinch.x - pinch.panX) * zoom / pinch.zoom;
      y = current.y - (pinch.y - pinch.panY) * zoom / pinch.zoom;
      transform();
    } else if (start && zoom > 1) {
      x = start.panX + e.clientX - start.x;
      y = start.panY + e.clientY - start.y;
      transform();
    }
  };
  stage.onpointercancel = () => { pointers.clear(); start = pinch = null; };
  stage.onpointerup = e => {
    if (!pointers.delete(e.pointerId)) return;
    if (pointers.size) { pinch = null; return; }
    if (!start || zoom > 1) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (dy > 80 && dy > Math.abs(dx)) close();
    else if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) move(dx < 0 ? 1 : -1);
    else if (e.target === stage && Math.hypot(dx,dy) < 8 && start.backdrop) close();
  };
  stage.ondblclick = e => {
    if (!e.target.closest(".viewer-photo")) return;
    zoom = zoom > 1 ? 1 : 2;
    x = y = 0;
    transform();
  };
  return { reset };
}
