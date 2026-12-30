const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

// Capture once per gesture. Use visual centers because a photo caption has
// a layout offset that is not part of the saved layer coordinates.
export function layerTransform(layers, boxes, selected, maxScale) {
  const items = [];
  for (const [index, layer] of layers.entries()) {
    if (!selected.has(layer.id)) continue;
    const {x,y,scale,angle} = boxes[index];
    items.push({layer, x, y, scale, angle, offsetY:layer.y-y});
  }
  if (!items.length) return null;
  const cx = items.reduce((sum, item) => sum + item.x, 0) / items.length;
  const cy = items.reduce((sum, item) => sum + item.y, 0) / items.length;
  const min = Math.max(...items.map(item => 0.1 / item.scale));
  const max = Math.min(...items.map(item => maxScale / item.scale));

  return ({dx = 0, dy = 0, factor = 1, rotation = 0, snap = false}) => {
    if (snap && rotation) {
      const angle = (items.length === 1 ? items[0].angle : 0) + rotation;
      const adjustment = Math.round(angle / (Math.PI/2)) * (Math.PI/2) - angle;
      if (Math.abs(adjustment) < 0.06) rotation += adjustment;
    }
    const scale = clamp(factor, min, max);
    const c = Math.cos(rotation) * scale, s = Math.sin(rotation) * scale;
    const points = items.map(({x,y,offsetY}) => ({
      x:cx + c*(x-cx) - s*(y-cy),
      y:cy + s*(x-cx) + c*(y-cy) + offsetY,
    }));
    // Limit translation once for the whole selection so edge layers never drift apart.
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const left = -2048-Math.min(...xs), right = 2048-Math.max(...xs);
    const top = -2048-Math.min(...ys), bottom = 2048-Math.max(...ys);
    if (left > right || top > bottom) return;
    dx = clamp(dx, left, right);
    dy = clamp(dy, top, bottom);
    items.forEach(({layer,angle,scale:initial}, i) => {
      layer.x = points[i].x + dx;
      layer.y = points[i].y + dy;
      layer.angle = (angle + rotation) % (2*Math.PI);
      layer.scale = clamp(initial * scale, 0.1, maxScale);
    });
  };
}

// Work in list order, keeping the dragged row under the pointer where possible.
export function moveLayerBlock(rows, selected, from, to) {
  if (from === to) return rows;
  const anchor = rows[from];
  const moving = selected.has(anchor.id) ? selected : new Set([anchor.id]);
  const block = rows.filter(row => moving.has(row.id));
  const rest = rows.filter(row => !moving.has(row.id));
  const slot = clamp(to - block.indexOf(anchor), 0, rest.length);
  rest.splice(slot, 0, ...block);
  return rest;
}
