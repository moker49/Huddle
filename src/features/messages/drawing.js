export const strokeWidths = [2, 5, 9, 14, 22];

// Individual strokes and bulk edits share one history. Restyling never copies point arrays.
export function strokeHistory(initial = []) {
  const strokes = [...initial], undo = [], redo = [];
  function apply(command, forward) {
    if (command.stroke) {
      if (forward) strokes.push(command.stroke);
      else strokes.pop();
    } else {
      const { key, value, before } = command;
      strokes.forEach((stroke, i) => {
        strokes[i] = { ...stroke, [key]: forward ? value : before[i] };
      });
    }
  }
  function commit(command) {
    apply(command, true);
    undo.push(command);
    redo.length = 0;
  }
  function travel(from, to) {
    if (!from.length) return;
    const command = from.pop();
    apply(command, from === redo);
    to.push(command);
  }
  return {
    strokes,
    add: stroke => commit({ stroke }),
    edit(key, value) {
      if (strokes.some(s => s[key] !== value)) {
        commit({ key, value, before: strokes.map(s => s[key]) });
      }
    },
    common(key) {
      const value = strokes[0]?.[key];
      return strokes.every(s => s[key] === value) ? value : undefined;
    },
    get changed() {
      return strokes.length !== initial.length ||
        strokes.some((s, i) => s.width !== initial[i].width || s.color !== initial[i].color);
    },
    get canUndo() { return undo.length > 0; },
    get canRedo() { return redo.length > 0; },
    undo: () => travel(undo, redo),
    redo: () => travel(redo, undo),
  };
}

// Stroke coordinates are centered on the stored PNG, before layer transforms.
export function drawingTransform(layer, sourceScale) {
  const { x = 0, y = 0, angle = 0, scale = 1, flipX, flipY } = layer || {};
  const factor = scale / sourceScale;
  const sx = flipX ? -factor : factor, sy = flipY ? -factor : factor;
  const c = Math.cos(angle), s = Math.sin(angle);
  return {
    factor,
    position(u, v) { return { x: x + c*u*sx - s*v*sy, y: y + s*u*sx + c*v*sy }; },
    local(px, py) { return [((px-x)*c + (py-y)*s)/sx, ((py-y)*c - (px-x)*s)/sy]; },
    apply(ctx) { ctx.translate(x,y); ctx.rotate(angle); ctx.scale(sx,sy); },
  };
}
