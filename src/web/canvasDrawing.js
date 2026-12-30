import { imageLayerSize } from "./canvasScene.js";

// Keep the drawing separate from the scene so the saved PNG contains only ink.
export function drawingSurface(stage, getColor, onHistoryChange) {
  const canvas = document.createElement("canvas");
  canvas.className = "canvas-drawing";
  canvas.width = stage.width;
  canvas.height = stage.height;
  const ctx = canvas.getContext("2d");
  ctx.lineCap = "round";
  ctx.lineWidth = 5 * canvas.width / stage.clientWidth;
  // Store points, not full-size canvas snapshots. Each pointer gesture is one edit.
  const strokes = [], undone = [];
  let pointer, previous, bounds;
  function syncHistory() {
    onHistoryChange(pointer === undefined && strokes.length > 0, pointer === undefined && undone.length > 0);
  }
  function travel(from, to) {
    if (pointer !== undefined || !from.length) return;
    to.push(from.pop());
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    bounds = undefined;
    for (const stroke of strokes) {
      previous = undefined;
      ctx.strokeStyle = stroke.color;
      for (const point of stroke.points) paintPoint(point);
    }
    syncHistory();
  }
  function stroke(event) {
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left) * canvas.width / rect.width;
    const y = (event.clientY - rect.top) * canvas.height / rect.height;
    if (x === previous?.x && y === previous.y) return;
    const point = { x, y };
    strokes.at(-1).points.push(point);
    paintPoint(point);
  }
  function paintPoint(point) {
    const { x, y } = point;
    const pad = ctx.lineWidth / 2 + 1;
    if (!bounds) bounds = { left: x, top: y, right: x, bottom: y };
    bounds.left = Math.max(0, Math.min(bounds.left, Math.floor(x - pad)));
    bounds.top = Math.max(0, Math.min(bounds.top, Math.floor(y - pad)));
    bounds.right = Math.min(canvas.width, Math.max(bounds.right, Math.ceil(x + pad)));
    bounds.bottom = Math.min(canvas.height, Math.max(bounds.bottom, Math.ceil(y + pad)));
    ctx.beginPath();
    ctx.moveTo(previous?.x ?? x, previous?.y ?? y);
    ctx.lineTo(x, y);
    ctx.stroke();
    previous = point;
  }
  canvas.onpointerdown = event => {
    if (pointer !== undefined || event.button) return;
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
    previous = undefined;
    undone.length = 0;
    ctx.strokeStyle = getColor();
    strokes.push({ color: ctx.strokeStyle, points: [] });
    syncHistory();
    stroke(event);
  };
  canvas.onpointermove = event => {
    if (pointer !== event.pointerId) return;
    const samples = event.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [event]) stroke(sample);
  };
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = event => {
    if (event.pointerId !== pointer) return;
    if (event.type === "pointerup") stroke(event);
    pointer = previous = undefined;
    syncHistory();
  };

  async function exportLayer(zoom, maxScale) {
    const { left, top, right, bottom } = bounds;
    const width = right - left, height = bottom - top;
    const sx = canvas.clientWidth / canvas.width / zoom;
    const sy = canvas.clientHeight / canvas.height / zoom;
    const w = width * sx, h = height * sy;
    const placement = {
      x: (left + right - canvas.width) * sx / 2,
      y: (top + bottom - canvas.height) * sy / 2,
      scale: Math.max(0.1, Math.min(maxScale, Math.max(w, h) / imageLayerSize)),
    };
    const cropped = document.createElement("canvas");
    // Pad tiny marks so the minimum layer scale doesn't enlarge a single dot.
    const side = Math.max(w, h, 0.1 * imageLayerSize);
    const density = Math.min(1 / sx, 1 / sy, 1536 / side);
    const padding = (side - Math.max(w, h)) / 2;
    cropped.width = Math.max(1, Math.round((w + 2 * padding) * density));
    cropped.height = Math.max(1, Math.round((h + 2 * padding) * density));
    cropped.getContext("2d").drawImage(canvas, left, top, width, height,
      padding * density, padding * density, w * density, h * density);
    const blob = await new Promise(resolve => cropped.toBlob(resolve));
    if (blob) return { file: new File([blob], "drawing.png", {type:"image/png"}), placement };
  }
  syncHistory();
  return {
    canvas, get bounds() { return bounds; }, exportLayer,
    undo: () => travel(strokes, undone),
    redo: () => travel(undone, strokes),
  };
}
