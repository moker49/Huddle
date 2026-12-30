import { drawingTransform, strokeHistory } from "../features/messages/drawing.js";
import { imageLayerSize } from "./canvasScene.js";

function paintStroke(ctx, stroke, start = 0) {
  const { points, color, width } = stroke;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(points[start], points[start + 1]);
  for (let i = start; i < points.length; i += 2) ctx.lineTo(points[i], points[i+1]);
  ctx.stroke();
}

export function drawingSurface(stage, layer, source, onChange) {
  const canvas = document.createElement("canvas");
  canvas.className = "canvas-drawing";
  const ctx = canvas.getContext("2d");
  const history = strokeHistory(source?.strokes);
  const transform = drawingTransform(layer, source?.scale ?? 1);
  const { strokes } = history;
  let pointer, zoom, editing = !!source, color = "#e1eae7", width = 5;
  function sync() {
    onChange({
      editing, active: pointer !== undefined,
      canUndo: history.canUndo, canRedo: history.canRedo, empty: !strokes.length,
      color: editing ? history.common("color") : color,
      width: editing ? history.common("width") : width,
    });
  }
  function redraw(nextZoom = zoom) {
    zoom = nextZoom;
    canvas.width = stage.width;
    canvas.height = stage.height;
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.scale(zoom * canvas.width / stage.clientWidth, zoom * canvas.height / stage.clientHeight);
    transform.apply(ctx);
    for (const stroke of strokes) paintStroke(ctx, stroke);
    canvas.style.opacity = (layer?.opacity ?? 100) / 100;
  }
  function record(event) {
    const rect = canvas.getBoundingClientRect();
    const points = strokes.at(-1).points;
    const start = Math.max(0, points.length - 2);
    const samples = event.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [event]) {
      const [x,y] = transform.local((sample.clientX-rect.left-rect.width/2)/zoom,
        (sample.clientY-rect.top-rect.height/2)/zoom);
      const u = Math.round(x*100)/100, v = Math.round(y*100)/100;
      if (points.at(-2) !== u || points.at(-1) !== v) points.push(u,v);
    }
    paintStroke(ctx, strokes.at(-1), start);
  }
  canvas.onpointerdown = event => {
    if (editing || pointer !== undefined || event.button) return;
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
    history.add({ color, width, points: [] });
    record(event);
    sync();
  };
  canvas.onpointermove = event => {
    if (pointer === event.pointerId) record(event);
  };
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = event => {
    if (pointer !== event.pointerId) return;
    if (event.type === "pointerup") record(event);
    pointer = undefined;
    sync();
  };

  async function exportLayer(maxScale) {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const {points, width} of strokes) {
      const pad = width / 2 + 1;
      for (let i = 0; i < points.length; i += 2) {
        left = Math.min(left, points[i]-pad);
        top = Math.min(top, points[i+1]-pad);
        right = Math.max(right, points[i]+pad);
        bottom = Math.max(bottom, points[i+1]+pad);
      }
    }
    const cx = (left+right)/2, cy = (top+bottom)/2;
    const side = Math.max(right-left, bottom-top);
    const scale = Math.max(0.1, Math.min(maxScale, side * transform.factor / imageLayerSize));
    const padded = Math.max(side, scale * imageLayerSize / transform.factor);
    const density = Math.min(3, 1536 / padded);
    const cropped = document.createElement("canvas");
    cropped.width = Math.ceil((right-left+padded-side)*density);
    cropped.height = Math.ceil((bottom-top+padded-side)*density);
    const ink = cropped.getContext("2d");
    ink.translate(cropped.width/2, cropped.height/2);
    ink.scale(density,density);
    ink.translate(-cx,-cy);
    for (const stroke of strokes) paintStroke(ink, stroke);
    const data = {
      version: 1, scale: padded / imageLayerSize,
      strokes: strokes.map(s => ({ ...s, points: s.points.map((n,i) =>
        Math.round((n - (i%2 ? cy : cx))*1000)/1000) })),
    };
    const serialized = JSON.stringify(data);
    if (serialized.length > 2 * 1048576 || strokes.length > 10000 || data.scale > 20 || data.scale < 0.01) {
      throw Error("Drawing too large. Undo a stroke or use a separate drawing layer.");
    }
    const blob = await new Promise(resolve => cropped.toBlob(resolve));
    if (!blob) throw Error("Couldn't prepare the drawing. Try again.");
    return { file: new File([blob], "drawing.png", {type:"image/png"}), data, serialized,
      placement: { ...transform.position(cx, cy), scale, drawing:true } };
  }
  function modify(action) {
    if (pointer !== undefined) return;
    action();
    redraw();
    sync();
  }
  return {
    canvas, redraw, sync, exportLayer,
    get changed() { return history.changed; },
    mode(edit) { if (pointer === undefined) { editing = edit && strokes.length > 0; sync(); } },
    set(key, value) {
      if (editing) modify(() => history.edit(key, value));
      else {
        if (key === "color") color = value;
        else width = value;
        sync();
      }
    },
    undo: () => modify(() => { history.undo(); if (!strokes.length) editing = false; }),
    redo: () => modify(history.redo),
  };
}
