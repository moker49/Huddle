import { encodePreviewTiers } from "./previewTiers.js";
import { progressivePreview, cachedThumbnail, loadThumbnail, fileUrl, isSticker, viewComposition } from "./media.js";
import { el, button } from "./ui.js";
import { pb } from "../services/pocketbase.js";
import { fadeIn } from "./motion.js";

export const imageLayerSize = 150;
export const identity = { x:0, y:0, angle:0, scale:1, flipX:false, flipY:false, opacity:100 };
export const original = layer => layer.id === "body" || layer.id === "photo";
export function bases(message) {
  const ids = [];
  if (message.body) ids.push("body");
  if (message.attachments.length) ids.push("photo");
  return ids.map(id => ({id, ...identity, owner:message.authorId, name:message.authorName}));
}

const font = "20px system-ui, sans-serif";
const measure = document.createElement("canvas").getContext("2d");
function textBox(text) {
  measure.font = font;
  const lines = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/(\s+)/)) {
      if (line && measure.measureText(line + word).width > 340) {
        lines.push(line.trimEnd());
        line = "";
      }
      for (const c of word) {
        if (measure.measureText(line + c).width > 340) {
          lines.push(line);
          line = "";
        }
        line += c;
      }
    }
    lines.push(line);
  }
  return {lines, w: Math.max(16, ...lines.map(line => measure.measureText(line).width)) + 6, h:lines.length * 28 + 4};
}

// All clients use the same logical coordinates. Only the final viewport fit changes.
export function scene(message, redraw, local = new Map()) {
  const pictures = new Map(), labels = new Map();
  const pending = new Set();
  const photo = message.attachments[0];
  let photoSize = photo && isSticker(photo) ? 144 : 320;
  function label(text) {
    if (!labels.has(text)) labels.set(text,textBox(text));
    return labels.get(text);
  }
  function picture(file) {
    if (!pictures.has(file.id)) {
      const img = new Image();
      pictures.set(file.id,img);
      pending.add(file.id);
      function settled() {
        pending.delete(file.id);
        redraw();
      }
      img.onload = () => {
        if (file === photo && isSticker(file, img)) photoSize = 144;
        settled();
      };
      img.onerror = settled;
      if (local.has(file.id)) img.src = local.get(file.id);
      else fileUrl(file,file.original).then(url => { img.src = url; }).catch(() => {
        pictures.set(file.id,null);
        settled();
      });
    }
    return pictures.get(file.id);
  }
  function layout(layers, measureOnly = false) {
    const caption = message.body && label(message.body);
    const boxes = layers.map(layer => {
      const source = layer.source || layer.id;
      const file = source === "photo" ? photo : layer.file;
      let box;
      if (file) {
        const img = measureOnly ? null : picture(file);
        const ratio = file.width / file.height || img?.naturalWidth / img?.naturalHeight || 1;
        const size = source === "photo" ? photoSize : imageLayerSize;
        box = {img,w:size * Math.min(1,ratio),h:size / Math.max(1,ratio)};
      } else box = source === "body" ? caption : label(layer.text);
      const y = layer.y - (source === "body" && photo ? caption.h/2 + photoSize/2 + 8 : 0);
      return {...box,...layer,y};
    });
    if (!boxes.length) return {boxes,left:0,top:0,width:0,height:0};
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const box of boxes) {
      const c = Math.abs(Math.cos(box.angle)), s = Math.abs(Math.sin(box.angle));
      const dx = (box.w*c + box.h*s)*box.scale/2, dy = (box.h*c + box.w*s)*box.scale/2;
      left = Math.min(left,box.x-dx);
      right = Math.max(right,box.x+dx);
      top = Math.min(top,box.y-dy);
      bottom = Math.max(bottom,box.y+dy);
    }
    return {boxes,left,top,width:right-left,height:bottom-top};
  }
  return {layout, get ready() { return !pending.size; }};
}

export function paint(canvas, boxes, zoom, x, y, selected) {
  const ctx = canvas.getContext("2d");
  ctx.resetTransform();
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.translate(x,y);
  ctx.scale(zoom,zoom);
  for (const box of boxes) {
    ctx.save();
    ctx.globalAlpha = (box.opacity ?? 100) / 100;
    ctx.translate(box.x,box.y);
    ctx.rotate(box.angle);
    ctx.scale(box.flipX ? -box.scale : box.scale, box.flipY ? -box.scale : box.scale);
    const {w,h,img} = box;
    if (box.lines) {
      ctx.font = font;
      ctx.fillStyle = box.color || "#e0e9e6";
      ctx.textBaseline = "middle";
      box.lines.forEach((line,i) => ctx.fillText(line,-w/2+3,-h/2+16+i*28));
    } else if (img?.complete && img.naturalWidth) ctx.drawImage(img,-w/2,-h/2,w,h);
    else if (!img || (img.src && img.complete)) {
      // Leave pending layers transparent so they never obscure layers below.
      ctx.fillStyle = "#202b29";
      ctx.fillRect(-w/2,-h/2,w,h);
      ctx.fillStyle = "#bccbc7";
      ctx.textAlign = "center";
      ctx.fillText("Image unavailable",0,0,w);
    }
    ctx.restore();
  }
  if (!selected?.size) return;
  for (const box of boxes) {
    if (!selected.has(box.id)) continue;
    ctx.save();
    const pixel = canvas.width / canvas.clientWidth / zoom;
    ctx.translate(box.x,box.y);
    ctx.rotate(box.angle);
    ctx.strokeStyle = "#82d5c7";
    ctx.lineWidth = 1.5*pixel;
    const w = box.w*box.scale+20*pixel, h = box.h*box.scale+20*pixel;
    ctx.strokeRect(-w/2,-h/2,w,h);
    ctx.restore();
  }
}

// Cache only finished pixels, never the card, editor, or its protected layer URLs.
const recent = new Map();
const maxPixels = 8 * 1024 * 1024; // Approximately 32 MiB of RGBA pixels.
let pixels = 0;
let accountId = pb.authStore.record?.id;
pb.authStore.onChange(() => {
  const next = pb.authStore.record?.id;
  if (next && accountId === next) return;
  accountId = next;
  recent.clear();
  pixels = 0;
});

export function compositionKey(message) {
  if (message.canvasPreview) return "remix:" + message.canvasPreview.id;
  // Background refreshes can reorder object keys or update nonvisual metadata.
  // Only the ordered layers and the inputs used to paint them affect the pixels.
  const fileKey = file => file && [file.id,file.original,file.width,file.height,!!file.expired];
  const layers = message.canvas.map(layer => [
    layer.id,layer.source,layer.opacity ?? 100,layer.x,layer.y,layer.scale,layer.angle,!!layer.flipX,!!layer.flipY,layer.text,layer.color,fileKey(layer.file),
  ]);
  return JSON.stringify(["canvas",message.id,message.body,layers,fileKey(message.attachments[0])]);
}

function copyPixels(source, target) {
  target.width = source.width;
  target.height = source.height;
  target.getContext("2d").drawImage(source,0,0);
}

function remember(key, canvas, width) {
  const size = canvas.width * canvas.height;
  if (recent.has(key) || size > maxPixels) return;
  while (recent.size >= 32 || pixels + size > maxPixels) {
    const oldest = recent.keys().next().value;
    pixels -= recent.get(oldest).size;
    recent.delete(oldest);
  }
  const image = document.createElement("canvas");
  copyPixels(canvas,image);
  recent.set(key,{image,width,size});
  pixels += size;
}

function render(canvas, {boxes,left,top,width,height}, zoom) {
  canvas.width = Math.max(1, Math.round(width * zoom));
  canvas.height = Math.max(1, Math.round(height * zoom));
  paint(canvas, boxes, zoom, -left * zoom, -top * zoom);
}

// Encode the cropped scene, independent of editor pan, selection and device scale.
export async function encodeRemixPreview(bounds) {
  if (!bounds.boxes.every(box => box.lines || box.img?.naturalWidth)) return;
  const canvas = document.createElement("canvas");
  const {width,height} = bounds;
  render(canvas,bounds,Math.min(3,1080/Math.max(width,height)));
  const {instant,thumb,detail} = await encodePreviewTiers(canvas);
  return {blob:detail || thumb,warm:detail && thumb,instant,size:{
    width:Math.min(canvas.width,Math.ceil(width)),
    height:Math.min(canvas.height,Math.ceil(height)),
  }};
}

// The media browser requests source layers only when opening or downloading a canvas.
export function renderComposition(message) {
  return new Promise((resolve,reject) => {
    const model = scene(message,draw);
    function draw() {
      try {
        const bounds = model.layout(message.canvas);
        if (!model.ready) return;
        if (!bounds.boxes.every(box => box.lines || box.img?.naturalWidth)) throw Error("Canvas unavailable.");
        const canvas = document.createElement("canvas");
        render(canvas,bounds,Math.min(3,2048/Math.max(bounds.width,bounds.height)));
        resolve(canvas);
      } catch (error) { reject(error); }
    }
    draw();
  });
}

export function composition(message, signal, previews, key = compositionKey(message)) {
  const canvas = el("canvas","");
  const card = button("", open, null, "composition");
  card.ariaLabel = "View remix";
  card.append(canvas);
  const preview = message.canvasPreview;
  const cached = recent.get(key);
  let model, currentPreview, painted = false, showingPreview = false;
  let full = canvas;
  function reserve({width,height}) {
    card.style.width = "min(100%, 390px, " + Math.ceil(width) + "px)";
    canvas.style.aspectRatio = width + "/" + height;
  }
  function open() {
    if (!painted) {
      if (preview?.instant && full === canvas) {
        full = document.createElement("canvas");
        if (currentPreview) {
          full.width = currentPreview.naturalWidth;
          full.height = currentPreview.naturalHeight;
          full.getContext("2d").drawImage(currentPreview,0,0);
        }
      } else if (showingPreview && full === canvas) {
        // The viewer can refine its own copy without resizing the chat underneath.
        full = document.createElement("canvas");
        copyPixels(canvas, full);
      }
      previews.unobserve(card);
      loadOriginals();
    }
    viewComposition(full,signal);
  }
  function loadOriginals() {
    if (painted || signal.aborted) return;
    model ??= scene(message, draw);
    draw();
  }
  function draw() {
    if (signal.aborted || painted) return;
    const bounds = model.layout(message.canvas);
    if (!model.ready) return;
    painted = true;
    model = null;
    const complete = bounds.boxes.every(box => box.lines || box.img?.naturalWidth);
    if (complete || full === canvas) {
      if (full === canvas) reserve(bounds);
      render(full, bounds, Math.min(3,2048/Math.max(bounds.width,bounds.height)));
      if (complete && !preview) remember(key,canvas,card.style.width);
      if (!showingPreview && bounds.boxes.some(box => !box.lines)) fadeIn(canvas, "--media-fade-duration");
    }
    full.dataset.ready = "true";
    full.dispatchEvent(new Event("paint"));
  }
  function showPreview(image, animate) {
    if (signal.aborted || painted || model) return;
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext("2d").drawImage(image,0,0);
    showingPreview = true;
    if (animate) fadeIn(canvas, "--media-fade-duration");
  }

  if (cached) {
    recent.delete(key);
    recent.set(key,cached);
    card.style.width = cached.width;
    copyPixels(cached.image,canvas);
    painted = true;
    canvas.dataset.ready = "true";
  } else if (preview) {
    reserve(preview);
    if (preview.instant) {
      progressivePreview(preview,card,previews,image => { currentPreview = image; });
      return card;
    }
    const image = cachedThumbnail(preview);
    if (image) showPreview(image, false);
    else {
      card.loadPreview = async background => {
        const entry = await loadThumbnail(preview, background).catch(() => null);
        if (signal.aborted) return;
        if (entry) showPreview(entry.image, true);
        else loadOriginals();
      };
      previews.observe(card, true);
    }
  } else {
    // Legacy remixes have no saved preview. Render the complete scene once.
    model = scene(message, draw);
    if (message.attachments.length || message.canvas.some(layer => layer.file)) {
      reserve(model.layout(message.canvas,true));
      card.loadPreview = loadOriginals;
      previews.observe(card);
    } else draw();
  }
  return card;
}
