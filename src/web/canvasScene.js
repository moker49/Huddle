import { cachedThumbnail, fileUrl, isSticker, viewComposition } from "./media.js";
import { el, button } from "./ui.js";
import { pb } from "../services/pocketbase.js";
import { fadeIn } from "./motion.js";

export const identity = { x:0, y:0, angle:0, scale:1 };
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
      const file = layer.id === "photo" ? photo : layer.file;
      let box;
      if (file) {
        const img = measureOnly ? null : picture(file);
        const ratio = file.width / file.height || img?.naturalWidth / img?.naturalHeight || 1;
        const size = layer.id === "photo" ? photoSize : 150;
        box = {img,w:size * Math.min(1,ratio),h:size / Math.max(1,ratio)};
      } else box = layer.id === "body" ? caption : label(layer.text);
      const y = layer.y - (layer.id === "body" && photo ? caption.h/2 + photoSize/2 + 8 : 0);
      return {...box,...layer,y};
    });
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
    ctx.translate(box.x,box.y);
    ctx.rotate(box.angle);
    ctx.scale(box.scale,box.scale);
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
  const box = boxes.find(b => b.id === selected);
  if (box) {
    const pixel = canvas.width / canvas.clientWidth / zoom;
    ctx.translate(box.x,box.y);
    ctx.rotate(box.angle);
    ctx.strokeStyle = "#82d5c7";
    ctx.lineWidth = 1.5*pixel;
    const w = box.w*box.scale+20*pixel, h = box.h*box.scale+20*pixel;
    ctx.strokeRect(-w/2,-h/2,w,h);
  }
}

// Cache only finished pixels, never the card, editor, or its protected layer URLs.
const recent = new Map();
const maxPixels = 8 * 1024 * 1024; // Approximately 32 MiB of RGBA pixels.
let pixels = 0;
pb.authStore.onChange(() => {
  recent.clear();
  pixels = 0;
});

export function compositionKey(message) {
  // Background refreshes can reorder object keys or update nonvisual metadata.
  // Only the ordered layers and the inputs used to paint them affect the pixels.
  const fileKey = file => file && [file.id,file.original,file.width,file.height,!!file.expired];
  const layers = message.canvas.map(layer => [
    layer.id,layer.x,layer.y,layer.scale,layer.angle,layer.text,layer.color,fileKey(layer.file),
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

export function composition(message, signal, previews, key = compositionKey(message)) {
  const canvas = el("canvas","");
  const card = button("", () => viewComposition(canvas,signal),null,"composition");
  card.ariaLabel = "View remix";
  card.append(canvas);
  const cached = recent.get(key);
  if (cached) {
    recent.delete(key);
    recent.set(key,cached);
    card.style.width = cached.width;
    copyPixels(cached.image,canvas);
    return card;
  }
  // Reserve the cropped space before fetching the protected images.
  const model = scene(message,draw);
  const hasImages = message.attachments.length || message.canvas.some(l => l.file);
  let painted = false, previewed = false;
  function draw() {
    if (signal.aborted || painted) return;
    const {boxes,left,top,width,height} = model.layout(message.canvas);
    if (!model.ready) return;
    painted = true;
    canvas.style.aspectRatio = "";
    const zoom = Math.min(3,2048/Math.max(width,height));
    canvas.width = Math.ceil(width*zoom);
    canvas.height = Math.ceil(height*zoom);
    card.style.width = "min(100%, 390px, " + Math.ceil(width) + "px)";
    paint(canvas,boxes,zoom,-left*zoom,-top*zoom);
    if (hasImages && boxes.every(box => box.lines || box.img?.naturalWidth))
      remember(key,canvas,card.style.width);
    if (hasImages && !previewed) fadeIn(canvas, "--media-fade-duration");
    canvas.dispatchEvent(new Event("paint"));
  }
  if (hasImages) {
    const bounds = model.layout(message.canvas,true);
    card.style.width = "min(100%, 390px, " + Math.ceil(bounds.width) + "px)";
    canvas.style.aspectRatio = bounds.width + "/" + bounds.height;
    // Paint only complete previews. The full scene still loads on intersection.
    for (const box of bounds.boxes) {
      const file = box.id === "photo" ? message.attachments[0] : box.file;
      if (file) box.img = cachedThumbnail(file);
    }
    if (bounds.boxes.every(box => box.lines || box.img)) {
      const {boxes, left, top, width, height} = bounds;
      const zoom = Math.min(1, 720 / Math.max(width, height));
      canvas.width = Math.ceil(width * zoom);
      canvas.height = Math.ceil(height * zoom);
      paint(canvas, boxes, zoom, -left * zoom, -top * zoom);
      previewed = true;
    }
    card.loadPreview = draw;
    previews.observe(card);
  } else draw();
  return card;
}
