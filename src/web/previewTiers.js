// All three images come from the same frame, including videos and transparent canvases.
function fit(source, limit) {
  const ratio = Math.min(1,limit/Math.max(source.width,source.height));
  if (ratio === 1) return source;
  const target = document.createElement("canvas");
  target.width = Math.max(1,Math.round(source.width*ratio));
  target.height = Math.max(1,Math.round(source.height*ratio));
  const ctx = target.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source,0,0,target.width,target.height);
  return target;
}

function instantPreview(source) {
  for (const [size,quality] of [[80,.47],[64,.32],[40,.28],[24,.25],[16,.2]]) {
    const data = fit(source,size).toDataURL("image/webp",quality);
    if (data.length <= 2755 && /^data:image\/(webp|png);base64,/.test(data)) return data;
  }
  throw Error("Could not create instant preview.");
}

async function encode(source, limit, bytes, quality) {
  let canvas = fit(source,limit);
  for (let i=0;i<6;i++) {
    const blob = await new Promise(resolve => canvas.toBlob(resolve,"image/webp",quality));
    if (!blob) break;
    if (blob.size <= bytes) return blob;
    if (i === 0 && blob.type === "image/webp") quality -= .18;
    else {
      const size = Math.max(canvas.width,canvas.height);
      canvas = fit(source,Math.floor(size*Math.min(.8,Math.sqrt(bytes/blob.size)*.92)));
    }
  }
  throw Error("Could not create media preview.");
}

export async function encodePreviewTiers(canvas, original) {
  const instant = instantPreview(canvas);
  const size = Math.max(canvas.width,canvas.height);
  // Only small static originals are eligible. Never substitute a video for a poster.
  const reusable = original && /^(image\/jpeg|image\/png)$/.test(original.type) && original.size <= 180*1024;
  if (reusable && size <= 360 && original.size <= 20*1024) return {instant};
  const [thumb,detail] = await Promise.all([
    encode(canvas,360,20*1024,.76),
    size > 360 && !reusable ? encode(canvas,1080,180*1024,.86) : undefined,
  ]);
  return {instant,thumb,detail};
}

export function previewName(blob) {
  return blob.type === "image/webp" ? "preview.webp" : "preview.png";
}
