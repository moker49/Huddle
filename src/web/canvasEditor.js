import { layerTransform, moveLayerBlock } from "../features/messages/canvasSelection.js";
import { strokeWidths } from "../features/messages/drawing.js";
import { drawingSurface } from "./canvasDrawing.js";
import { durationMs } from "./motion.js";
import { app, button, confirmDiscardChanges, dismissOnBackdrop, el, header, huddleIcon, icon, tool } from "./ui.js";
import { pb, request } from "../services/pocketbase.js";
import { mapPocketBaseMessage } from "../services/messageService.js";
import { addMedia, fileUrl, replaceRemixPreview } from "./media.js";
import { onKeyboardImage } from "./native.js";
import { bases, encodeRemixPreview, identity, original, paint, scene } from "./canvasScene.js";

function colorTools(label, glyph, paletteLabel, initial, changeColor) {
  const option = tool(label, huddleIcon(glyph));
  option.disabled = true;
  const palette = el("div", "canvas-palette");
  palette.setAttribute("role", "group");
  palette.ariaLabel = paletteLabel;
  function highlight(value) {
    for (const swatch of palette.children) swatch.ariaPressed = String(swatch.value === value);
  }
  const colors = {
    Pearl:"#e1eae7", Black:"#192420", Red:"#ff6262", Yellow:"#ffe066",
    Green:"#89e889", Blue:"#6699ff", Violet:"#bd92ff",
  };
  for (const [name, value] of Object.entries(colors)) {
    const swatch = button("", () => { highlight(value); changeColor(value); });
    swatch.ariaLabel = name;
    swatch.value = value;
    swatch.style.setProperty("--swatch", value);
    palette.append(swatch);
  }
  if (initial !== null) {
    highlight(initial ?? colors.Pearl);
    changeColor(initial ?? colors.Pearl);
  }
  return { controls: el("div", "canvas-tools canvas-color-tools", option, palette), option, highlight };
}

export function supportsCanvas(m) {
  const file = m.attachments?.[0];
  return m.editing !== undefined && !m.status && !m.isDeleted && (!file ? !!(m.body || m.canvas?.length) :
    m.attachments.length === 1 && file.type === "photo" && (!file.expired || m.canvas) && !/\.gif$/i.test(file.original));
}

export async function editCanvas(target, user, route, refresh, setNavigationGuard) {
  const key = {topicId:target.topicId,messageId:target.id};
  const creating = !target.id;
  const opened = creating ? null : await request("canvas-open", key);
  const maxScale = opened?.maxScale ?? 20;
  const session = creating
    ? {topicId:key.topicId, clientRequestId:crypto.randomUUID(), replyToMessageId:target.replyToMessageId}
    : {...key,token:opened.token,revision:opened.revision};
  const release = () => request("canvas-release",session).catch(() => {});
  if (route.aborted) return creating ? undefined : release();
  const message = creating ? {authorId:user.id, body:"", attachments:[]} : mapPocketBaseMessage(opened.message);
  const moderator = message.authorId === user.id;
  const mine = layer => layer.owner === user.id;
  const initial = message.canvas?.map(layer => ({...identity,...layer})) || bases(message);
  let layers = structuredClone(initial), multi = false;
  let selected = new Set(layers.filter(mine).slice(0,1).map(layer => layer.id));
  const undo = [], redo = [];
  const controller = new AbortController();
  const {signal} = controller;
  const uploads = new Map(), local = new Map(), localUploads = new Map();
  let saving = false, savedMessage, leaseWarning = "";
  const dialog = el("dialog","canvas-editor");
  const stage = el("canvas","canvas-workspace");
  const status = el("small","canvas-status");
  status.ariaLive = "polite";
  const model = scene(message, draw, local);
  const save = button(creating ? "Send" : "Save",submit);
  const back = tool("Undo","undo");
  const forward = tool("Redo","redo");
  back.onclick = () => travel(undo,redo);
  forward.onclick = () => travel(redo,undo);
  function flip(axis) {
    if (!selected.size || pointers.size || saving) return;
    const apply = selectionTransform();
    change(() => apply({flip:axis}));
  }
  const horizontal = tool("Flip horizontal", huddleIcon("flip-horizontal"), () => flip("x"));
  const vertical = tool("Flip vertical", huddleIcon("flip-vertical"), () => flip("y"));
  const picker = el("input","");
  picker.type = "file";
  picker.accept = "image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif";
  picker.multiple = true;
  picker.onchange = () => insert([...picker.files]);
  const layerButton = tool("Layers","layers",list);
  layerButton.classList.add("canvas-layer-button");
  const count = el("span","layer-count");
  layerButton.append(count);
  const drawTool = tool("Draw", huddleIcon("gesture"), () => drawLayer());
  const reset = tool("Reset layer", "restore");
  reset.onclick = () => {
    if (pointers.size) return;
    change(() => {
      for (const layer of layers) if (selected.has(layer.id) && mine(layer)) Object.assign(layer, identity);
    });
  };
  const bar = el("div","canvas-tools",
    tool("Add image","add_photo_alternate",() => { picker.value = ""; picker.click(); }),
    tool("Add text","text_fields",() => textLayer()),
    drawTool,layerButton,horizontal,vertical,reset);
  const title = creating ? "Canvas" : "Remix";
  dialog.append(header(title,tool("Close","close",cancel),back,forward,save),
    el("div","canvas-stage",stage,status),bar);
  dialog.ariaLabel = title;
  const current = () => selected.size === 1 ? layers.find(l => selected.has(l.id) && mine(l)) : undefined;
  const snapshot = () => ({layers:structuredClone(layers), selected:new Set(selected), multi});
  const changed = () => JSON.stringify(layers) !== JSON.stringify(initial);
  const busy = () => uploads.size > 0 || layers.some(l => localUploads.get(l.file?.id) === null);
  let notice = "", noticeTimer;
  function showStatus() {
    const upload = uploads.values().next().value;
    status.textContent = leaseWarning || notice || (upload ? "Adding image · " + upload.progress : "");
  }
  function notify(text) {
    notice = text;
    showStatus();
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice = ""; showStatus(); }, 3500);
  }
  function record(before) {
    if (JSON.stringify(before.layers) !== JSON.stringify(layers)) {
      undo.push(before);
      if (undo.length > 60) undo.shift();
      redo.length = 0;
    }
    update();
  }
  function change(fn) {
    if (saving) return;
    const before = snapshot();
    fn();
    record(before);
  }
  function travel(from,to) {
    if (saving || !from.length) return;
    to.push(snapshot());
    ({layers,selected,multi} = from.pop());
    update();
  }
  function update() {
    back.disabled = !undo.length;
    forward.disabled = !redo.length;
    count.textContent = selected.size > 1 ? selected.size : "";
    layerButton.ariaLabel = multi ? "Layers, " + selected.size + " selected" : "Layers";
    horizontal.disabled = vertical.disabled = !selected.size;
    reset.title = reset.ariaLabel = selected.size > 1 ? "Reset selected layers" : "Reset layer";
    reset.disabled = !layers.some(layer => selected.has(layer.id) && mine(layer) &&
      Object.keys(identity).some(key => layer[key] !== identity[key]));
    showStatus();
    draw();
  }
  let zoom = 1;
  const pointers = new Map();
  let start, beforeGesture;
  function draw() {
    if (!stage.clientWidth || signal.aborted) return;
    const pixel = Math.min(2,devicePixelRatio);
    const w = stage.clientWidth, h = stage.clientHeight;
    stage.width = Math.round(w*pixel);
    stage.height = Math.round(h*pixel);
    const {boxes,left,top,width,height} = model.layout(layers);
    save.disabled = !canSubmit();
    if (w<=32 || h<=32) return;
    if (!pointers.size) zoom = Math.min((w-32)/Math.max(400,-2*left,2*(left+width)),
      (h-32)/Math.max(400,-2*top,2*(top+height)));
    const index = activeDrawing?.foreground ? boxes.findIndex(box => box.id === writingId) : -1;
    const split = index >= 0;
    const visible = split ? boxes.slice(0, index) : boxes.filter(box => box.id !== writingId);
    paint(stage, visible, zoom*pixel, stage.width/2, stage.height/2, pointers.size || cancelMode ? null : selected);
    activeDrawing?.redraw(zoom);
    if (split) {
      const { foreground } = activeDrawing;
      foreground.width = stage.width;
      foreground.height = stage.height;
      paint(foreground, boxes.slice(index+1), zoom*pixel, stage.width/2, stage.height/2);
    }
  }
  function gesture() {
    const [a,b=a] = pointers.values();
    return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.max(1,Math.hypot(b.x-a.x,b.y-a.y)),a:Math.atan2(b.y-a.y,b.x-a.x)};
  }
  const clamp = (n,min,max) => Math.max(min,Math.min(max,n));
  function selectionTransform() {
    return layerTransform(layers, model.layout(layers).boxes, selected, maxScale);
  }
  stage.onpointerdown = e => {
    if (!selected.size || saving || e.button || pointers.size >= 2) return;
    stage.setPointerCapture(e.pointerId);
    if (!pointers.size) beforeGesture = snapshot();
    pointers.set(e.pointerId,e);
    start = {...gesture(), apply:selectionTransform()};
    draw();
  };
  stage.onpointermove = e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId,e);
    const g = gesture();
    start.apply({
      dx:(g.x-start.x)/zoom, dy:(g.y-start.y)/zoom,
      factor:g.d/start.d, rotation:g.a-start.a, snap:true,
    });
    draw();
  };
  stage.onpointerup = stage.onpointercancel = e => {
    if (!pointers.delete(e.pointerId)) return;
    if (pointers.size) start = {...gesture(), apply:selectionTransform()};
    else record(beforeGesture);
  };
  stage.onwheel = e => {
    if (!selected.size || pointers.size || saving) return;
    e.preventDefault();
    const apply = selectionTransform();
    change(() => apply(e.shiftKey ? {rotation:Math.sign(e.deltaY)*Math.PI/36} :
      {factor:Math.exp(-e.deltaY/500)}));
  };
  stage.ondblclick = () => { if (current()?.text) textLayer(current()); };
  function add(props) {
    change(() => {
      const id = crypto.randomUUID();
      selected = new Set([id]);
      multi = false;
      layers.push({id,owner:user.id,name:user.displayName,...identity,...props});
    });
  }
  const drawingSources = new Map();
  let cancelMode, writingId, activeDrawing;
  async function editDrawing(layer, sheet) {
    const file = layer.file;
    let source = drawingSources.get(file.id);
    if (!source) {
      try {
        const response = await fetch(await fileUrl(file, file.strokes), { signal });
        if (!response.ok) throw Error();
        source = await response.json();
        if (source.version !== 1 || !source.strokes?.length) throw Error();
        drawingSources.set(file.id, source);
      } catch {
        if (!signal.aborted && sheet.open) {
          sheet.close();
          notify("Couldn't load the drawing. Try again.");
        }
        return;
      }
    }
    if (!sheet.open || signal.aborted || !layers.includes(layer)) return;
    sheet.close();
    drawLayer(layer, source);
  }
  function drawLayer(layer, source) {
    if (cancelMode || saving || pointers.size) return;
    if (!layer && layers.length + uploads.size >= 32) return notify("Up to 32 layers");
    const { controls, option, highlight } = colorTools("Stroke size", "format-line-weight", "Stroke color", null,
      value => drawing.set("color", value));
    const undoStroke = tool("Undo stroke", "undo");
    const redoStroke = tool("Redo stroke", "redo");
    const drawMode = el("button", "", icon("check"), "Draw");
    const editMode = el("button", "", icon("check"), "Edit");
    const modes = el("div", "drawing-modes", drawMode, editMode);
    modes.setAttribute("role", "group");
    modes.ariaLabel = "Drawing mode";
    const strokeBar = el("header", "app-bar", modes, undoStroke, redoStroke, button("Done", finish));
    const sizes = el("div", "stroke-sizes");
    sizes.setAttribute("role", "group");
    sizes.ariaLabel = "Stroke size";
    sizes.id = "stroke-sizes";
    option.disabled = false;
    option.setAttribute("aria-controls", sizes.id);
    function showSizes(open) {
      sizes.hidden = !open;
      option.ariaExpanded = String(open);
    }
    option.onclick = () => showSizes(sizes.hidden);
    for (const width of strokeWidths) {
      const sample = button("", () => {
        showSizes(false);
        drawing.set("width", width);
        option.focus({preventScroll:true});
      });
      sample.ariaLabel = "Stroke width " + width;
      sample.style.setProperty("--stroke-width", width + "px");
      sizes.append(sample);
    }
    controls.append(sizes);
    showSizes(false);
    function outside(event) {
      if (sizes.hidden || sizes.contains(event.target) || option.contains(event.target)) return;
      showSizes(false);
      if (event.target === drawing.canvas) event.stopPropagation();
    }
    dialog.addEventListener("pointerdown", outside, true);
    const drawing = drawingSurface(stage, layer, source, state => {
      drawMode.ariaPressed = String(!state.editing);
      editMode.ariaPressed = String(state.editing);
      editMode.disabled = state.empty;
      undoStroke.disabled = !state.canUndo;
      redoStroke.disabled = !state.canRedo;
      controls.inert = strokeBar.inert = state.active;
      highlight(state.color);
      option.title = option.ariaLabel = "Stroke size, " + (state.width ?? "mixed");
      for (const [i,sample] of [...sizes.children].entries()) {
        sample.ariaPressed = String(strokeWidths[i] === state.width);
      }
    });
    drawMode.onclick = () => drawing.mode(false);
    editMode.onclick = () => drawing.mode(true);
    undoStroke.onclick = drawing.undo;
    redoStroke.onclick = drawing.redo;
    const heading = dialog.querySelector("header");
    function exit() {
      dialog.removeEventListener("pointerdown", outside, true);
      cancelMode = activeDrawing = writingId = undefined;
      drawing.canvas.remove();
      drawing.foreground?.remove();
      controls.replaceWith(bar);
      strokeBar.replaceWith(heading);
      draw();
    }
    async function finish() {
      if (!drawing.changed) return exit();
      strokeBar.inert = controls.inert = drawing.canvas.inert = true;
      try {
        const result = await drawing.exportLayer(maxScale);
        if (signal.aborted || activeDrawing !== drawing) return;
        exit();
        insertLocalImage(result.file, result, layer);
      } catch (error) {
        strokeBar.inert = controls.inert = drawing.canvas.inert = false;
        notify(error.message);
      }
    }
    cancelMode = async () => {
      if (dialog.open && !sizes.hidden) return showSizes(false);
      if (dialog.open && (controls.inert || (drawing.changed && !await confirmDiscardChanges()))) return;
      if (activeDrawing === drawing) exit();
    };
    activeDrawing = drawing;
    writingId = layer?.id;
    heading.replaceWith(strokeBar);
    bar.replaceWith(controls);
    stage.after(drawing.canvas);
    if (layer && layer !== layers.at(-1)) {
      drawing.foreground = el("canvas", "canvas-drawing foreground");
      drawing.canvas.after(drawing.foreground);
    }
    drawing.sync();
    draw();
  }

  function textLayer(layer) {
    if (cancelMode || saving) return;
    if (!layer && layers.length + uploads.size >= 32) { notify("Up to 32 layers"); return; }
    const field = el("textarea","canvas-text");
    field.ariaLabel = layer ? "Edit text" : "Add text";
    field.rows = 1;
    field.maxLength = 500;
    field.value = layer?.text || "";
    let color;
    const { controls } = colorTools("Font", "format-font", "Text color", layer?.color, value => {
      color = value;
      field.style.color = value;
    });
    const done = button("Done", () => finish(true));
    const textBar = header("Text", null, done);
    const metrics = document.createElement("canvas").getContext("2d");
    // Keep the textarea focused while choosing a swatch, including on touch.
    done.onpointerdown = controls.onpointerdown = event => event.preventDefault();
    const overlay = el("div","canvas-writing",textBar,el("div","canvas-text-area",field),controls);
    const viewport = window.visualViewport;
    function resizeText() {
      const style = getComputedStyle(field);
      metrics.font = style.font;
      const width = Math.max(...field.value.split("\n").map(line => metrics.measureText(line).width));
      field.style.width = Math.ceil(width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 2) + "px";
      field.style.height = "auto";
      field.style.height = field.scrollHeight + "px";
      done.disabled = !field.value.trim();
    }
    function fit() {
      if (viewport) {
        overlay.style.top = viewport.offsetTop + "px";
        overlay.style.height = viewport.height + "px";
      }
      resizeText();
    }
    function finish(apply) {
      if (!overlay.isConnected) return;
      field.onblur = null;
      viewport?.removeEventListener("resize",fit);
      viewport?.removeEventListener("scroll",fit);
      cancelMode = undefined;
      writingId = undefined;
      overlay.remove();
      for (const child of dialog.children) child.inert = false;
      dialog.classList.remove("writing");
      const value = field.value.trim();
      if (!apply || !value) return draw();
      if (layer) change(() => { layer.text = value; layer.color = color; });
      else add({text:value,color});
    }
    let confirming = false;
    cancelMode = async () => {
      const value = field.value.trim();
      const dirty = value !== (layer?.text ?? "") || (value && color !== layer?.color);
      if (dialog.open && dirty) {
        if (confirming) return;
        // Opening the confirmation moves focus away from the textarea.
        confirming = true;
        const discard = await confirmDiscardChanges();
        confirming = false;
        if (!discard) return field.focus({preventScroll:true});
      }
      finish(false);
    };
    onKeyboardImage(field, file => {
      finish(true);
      insertLocalImage(file);
    });
    writingId = layer?.id;
    draw();
    field.onblur = () => { if (!confirming) finish(dialog.open && !signal.aborted); };
    field.oninput = resizeText;
    field.onkeydown = event => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
        event.preventDefault();
        if (!done.disabled) finish(true);
      }
    };
    for (const child of dialog.children) child.inert = true;
    dialog.classList.add("writing");
    dialog.append(overlay);
    viewport?.addEventListener("resize",fit);
    viewport?.addEventListener("scroll",fit);
    fit();
    field.focus({preventScroll:true});
    field.setSelectionRange(field.value.length,field.value.length);
  }
  // Keep a stable local ID through transforms and undo/redo. Resolve it
  // to the uploaded file only when serializing the final composition.
  async function insertLocalImage(file, drawing, replaced) {
    if (saving || signal.aborted) return;
    if (!replaced && layers.length + uploads.size >= 32) {
      notify("Up to 32 layers");
      return;
    }
    const id = crypto.randomUUID();
    const url = URL.createObjectURL(file);
    local.set(id, url);
    localUploads.set(id, null);
    signal.addEventListener("abort", () => URL.revokeObjectURL(url), {once:true});
    if (drawing) drawingSources.set(id, drawing.data);
    const props = {file:{id}, ...drawing?.placement};
    if (replaced) {
      // A fresh ID lets the server retain the old file if a duplicate still uses it.
      change(() => {
        const copy = { ...replaced, ...props, id: crypto.randomUUID() };
        layers[layers.indexOf(replaced)] = copy;
        selected = new Set([copy.id]);
        multi = false;
      });
    } else add(props);
    function fail() {
      if (signal.aborted) return;
      local.delete(id);
      localUploads.delete(id);
      URL.revokeObjectURL(url);
      drawingSources.delete(id);
      const restore = list => list.flatMap(layer => {
        if (layer.file?.id !== id) return [layer];
        return replaced ? [{ ...layer, file:replaced.file, x:replaced.x, y:replaced.y, scale:replaced.scale }] : [];
      });
      layers = restore(layers);
      for (const state of [...undo, ...redo, beforeGesture].filter(Boolean)) {
        state.layers = restore(state.layers);
        for (const key of state.selected) if (!state.layers.some(l => l.id === key)) state.selected.delete(key);
      }
      for (const key of selected) if (!layers.some(l => l.id === key)) selected.delete(key);
      update();
      notify(drawing ? "Drawing upload failed." : "Sticker upload failed. Choose it again to retry.");
    }
    try {
      // Flatten animated keyboard images without blocking the first draw.
      if (file.type === "image/gif" || file.type === "image/webp") {
        const bitmap = await createImageBitmap(file);
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext("2d").drawImage(bitmap, 0, 0);
        bitmap.close();
        const png = await new Promise(resolve => canvas.toBlob(resolve));
        if (!png) throw Error();
        file = new File([png], "sticker.png", { type: "image/png" });
      }
      if (signal.aborted) return;
      const upload = new Map();
      addMedia([file], key.topicId, upload, () => {
        const item = upload.values().next().value;
        if (!item || (!item.error && !item.id)) return;
        upload.clear();
        item.dispose();
        if (item.error) return fail();
        localUploads.set(id, {id:item.id,width:item.width,height:item.height,original:item.original});
        update();
      }, signal, false, drawing?.serialized);
      if (!upload.size) fail();
    } catch { fail(); }
  }
  function insert(files) {
    if (!files.length || saving) return;
    if (files.some(f => !/\.(png|webp|jpe?g|avif|heic|heif)$/i.test(f.name) || !f.size || f.size > 10*1048576)) {
      notify("Choose still images up to 10 MB each."); return;
    }
    if (layers.length+files.length+uploads.size>32 || files.length+uploads.size>30) { notify("Up to 32 layers and 30 images per upload"); return; }
    addMedia(files,key.topicId,uploads,() => {
      if (signal.aborted) return;
      for (const [k,item] of uploads) {
        if (item.error) {
          uploads.delete(k);
          item.dispose();
          update();
          notify(item.error);
        } else if (item.id) {
          uploads.delete(k);
          const {id,width,height,original} = item;
          local.set(id,item.url);
          add({file:{id,width,height,original}});
        } else {
          save.disabled = true;
          showStatus();
        }
      }
    },signal);
  }
  dialog.onpaste = event => {
    if (cancelMode) return;
    if (!event.clipboardData.files.length) return;
    event.preventDefault();
    insert([...event.clipboardData.files]);
  };
  function list() {
    const sheet = el("dialog","bottom-sheet canvas-layers");
    sheet.ariaLabel = "Layers";
    const group = el("div","huddle-group");
    let opacityMode = false;
    const opacityToggle = button("Opacity", () => {
      opacityMode = !opacityMode;
      render();
    }, huddleIcon("opacity"));
    const toggle = button("Multi-select", () => {
      multi = opacityMode || !multi;
      opacityMode = false;
      if (!multi && selected.size > 1) selected = new Set([...selected].slice(-1));
      render();
      update();
    }, "layers", "multi-select");
    function reflectSelection() {
      toggle.ariaPressed = String(multi && !opacityMode);
      opacityToggle.ariaPressed = String(opacityMode);
      for (const row of group.children) {
        const chosen = selected.has(row.dataset.layer);
        row.classList.toggle("chosen", chosen);
        row.querySelector(".canvas-choice").ariaPressed = String(chosen);
      }
    }
    function dragLayer(event,layer) {
      if (event.button || !event.isPrimary || group.children.length < 2 || group.classList.contains("dragging")) return;
      const handle = event.currentTarget;
      const order = [...layers].reverse();
      const rows = [...group.children];
      for (const r of rows) for (const animation of r.getAnimations()) animation.finish();
      const from = order.indexOf(layer);
      const moving = selected.has(layer.id) ? selected : new Set([layer.id]);
      const lifted = rows.filter(r => moving.has(r.dataset.layer));
      if (lifted.length === rows.length) return;
      // Measure the resting slots once so moving rows never affect hit testing.
      const pitch = rows[1].offsetTop - rows[0].offsetTop;
      const startScroll = sheet.scrollTop;
      let y = event.clientY, to = from, frame;
      handle.setPointerCapture(event.pointerId);
      group.classList.add("dragging");
      for (const r of lifted) r.classList.add("lifted");
      function position() {
        const offset = clamp(y-event.clientY+sheet.scrollTop-startScroll,-from*pitch,(rows.length-1-from)*pitch);
        to = from + Math.round(offset/pitch);
        const next = moveLayerBlock(order, moving, from, to);
        const anchor = next.indexOf(layer);
        const follow = anchor === to ? offset - (to-from)*pitch : 0;
        rows.forEach((r,i) => {
          const slot = next.indexOf(order[i]);
          const shift = (slot-i)*pitch + (lifted.includes(r) ? follow : 0);
          r.style.transform = shift ? "translateY("+shift+"px)" : "";
        });
      }
      function scroll() {
        if (!sheet.open || !handle.isConnected) return;
        const bounds = sheet.getBoundingClientRect();
        const speed = clamp((Math.min(0,y-bounds.top-56)+Math.max(0,y-bounds.bottom+56))/4,-12,12);
        const before = sheet.scrollTop;
        sheet.scrollTop += speed;
        if (sheet.scrollTop === before) return;
        position();
        frame = requestAnimationFrame(scroll);
      }
      function finish(e) {
        if (e.pointerId !== event.pointerId) return;
        cancelAnimationFrame(frame);
        handle.onpointermove = handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = null;
        group.classList.remove("dragging");
        for (const r of lifted) r.classList.remove("lifted");
        if (e.type !== "pointerup" || to === from || !sheet.open) {
          for (const other of rows) other.style.transform = "";
          return;
        }
        const tops = new Map(rows.map(r => [r.dataset.layer,r.getBoundingClientRect().top]));
        reorder(order,from,to);
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const duration = durationMs("--layer-duration");
        [...group.children].forEach(r => {
          const delta = tops.get(r.dataset.layer)-r.getBoundingClientRect().top;
          if (delta) r.animate([{transform:"translateY("+delta+"px)"},{transform:"none"}],
            {duration,easing:"ease-out"});
        });
      }
      handle.onpointermove = e => {
        if (e.pointerId !== event.pointerId) return;
        y = e.clientY;
        cancelAnimationFrame(frame);
        position();
        frame = requestAnimationFrame(scroll);
      };
      handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = finish;
    }
    function reorder(order,from,to) {
      const next = moveLayerBlock(order,selected,from,to);
      change(() => { layers = next.reverse(); });
      render();
    }
    function duplicateLayer(layer, index, box) {
      if (layers.length + uploads.size >= 32) return;
      const copy = { ...layer, id: crypto.randomUUID() };
      if (layer.id === "body" && message.body.length <= 500) {
        copy.text = message.body;
        copy.y = box.y;
      } else if (original(layer)) copy.source = layer.id;
      copy.x += copy.x > 2032 ? -16 : 16;
      copy.y += copy.y > 2032 ? -16 : 16;
      change(() => {
        layers.splice(index + 1, 0, copy);
        selected = new Set([copy.id]);
      });
      render();
    }
    function opacityControls(row, layer) {
      const amount = el("span","opacity-value");
      amount.ariaLive = "polite";
      const decrease = tool("Decrease opacity", huddleIcon("minus"));
      const increase = tool("Increase opacity", "add");
      function reflect() {
        amount.textContent = layer.opacity + "%";
        decrease.disabled = !mine(layer) || layer.opacity === 0;
        increase.disabled = !mine(layer) || layer.opacity === 100;
      }
      function adjust(step) {
        change(() => { layer.opacity = clamp(layer.opacity + step, 0, 100); });
        reflect();
      }
      decrease.onclick = () => adjust(-10);
      increase.onclick = () => adjust(10);
      reflect();
      row.append(decrease,amount,increase);
    }
    function render() {
      group.replaceChildren();
      const {boxes} = model.layout(layers);
      for (const layer of [...layers].reverse()) {
        const index = layers.indexOf(layer);
        const row = el("div","row item sheet-action layer-row");
        row.dataset.layer = layer.id;
        const label = layer.id === "body" ? "Original text" : layer.id === "photo" ? "Original photo" : layer.source === "body" ? message.body : layer.text || (layer.drawing ? "Drawing" : "Image");
        const choose = button("",() => {
          if (multi && !opacityMode) {
            if (!selected.delete(layer.id)) selected.add(layer.id);
            reflectSelection();
          } else {
            selected = new Set([layer.id]);
            sheet.close();
          }
          update();
        },null,"grow canvas-choice");
        choose.disabled = !mine(layer);
        const image = boxes[index].img;
        choose.append(image?.src ? image.cloneNode() : icon(layer.text || layer.id === "body" || layer.source === "body" ? "text_fields" : "image"),
          el("span","grow",el("span","",label),el("small","",mine(layer) ? "You" : layer.name)));
        if (mine(layer)) {
          const handle = tool("Drag to reorder","drag_handle",() => {});
          handle.classList.add("layer-grip");
          handle.setAttribute("aria-keyshortcuts","ArrowUp ArrowDown");
          handle.onkeydown = event => {
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            event.preventDefault();
            const next = index + (event.key === "ArrowUp" ? 1 : -1);
            if (next < 0 || next >= layers.length) return;
            reorder([...layers].reverse(), layers.length-1-index, layers.length-1-next);
            group.children[layers.length-1-layers.indexOf(layer)].querySelector(".layer-grip").focus();
          };
          handle.onpointerdown = event => dragLayer(event,layer);
          row.append(handle,choose);
        } else row.append(icon("lock"),choose);
        if (opacityMode) {
          opacityControls(row, layer);
        } else if (multi) {
          if (mine(layer)) row.append(icon("check"));
        } else {
          if (mine(layer)) {
            if (layer.text) row.append(tool("Edit text","edit",() => {
              sheet.close();
              textLayer(layer);
            }));
            if (layer.drawing && (layer.file?.strokes || drawingSources.has(layer.file?.id))) {
              row.append(tool("Edit drawing", "edit", () => editDrawing(layer, sheet)));
            }
            const duplicate = tool("Duplicate layer", huddleIcon("content-copy"),
              () => duplicateLayer(layer, index, boxes[index]));
            duplicate.disabled = layers.length + uploads.size >= 32;
            row.append(duplicate);
          }
          if (!original(layer) && (mine(layer) || moderator)) row.append(tool("Delete layer","delete",() => {
            change(() => { layers.splice(index,1); selected.delete(layer.id); });
            render();
          }));
        }
        group.append(row);
      }
      reflectSelection();
    }
    sheet.append(el("div","sheet-handle"), group,
      el("div","layer-actions",toggle,opacityToggle));
    render();
    dismissOnBackdrop(sheet);
    dialog.append(sheet);
    sheet.onclose = () => sheet.remove();
    sheet.showModal();
  }
  async function renew(reclaim = false) {
    try {
      try { await request("canvas-renew",session); }
      catch (error) {
        if (!reclaim || signal.aborted) throw error;
        const reopened = await request("canvas-open",{...key,revision:session.revision});
        session.token = reopened.token;
        if (signal.aborted) { await release(); return false; }
      }
      leaseWarning = "";
    } catch (error) {
      leaseWarning = error.message;
    }
    update();
    return !leaseWarning;
  }
  function canSubmit() {
    return layers.length > 0 && !saving && !busy() && changed() && model.ready;
  }
  async function submit() {
    if (!canSubmit()) return;
    saving = true;
    bar.inert = true;
    dialog.querySelector("header").inert = true;
    try {
      const bounds = model.layout(layers);
      const resolved = layers.map(layer => localUploads.has(layer.file?.id)
        ? {...layer, file:localUploads.get(layer.file.id)} : layer);
      const [renewed, preview] = await Promise.all([creating || renew(true), encodeRemixPreview(bounds)]);
      if (!renewed || signal.aborted) return;
      if (creating && !preview) throw Error("An image could not load. Remove it or add it again.");
      savedMessage = await request(creating ? "send" : "canvas-save", {
        ...session, layers:resolved, previewSize:preview?.size, instant:preview?.instant,
      }, {thumbnail:preview?.blob,warm:preview?.warm});
      if (!signal.aborted) {
        try { await replaceRemixPreview(message.canvasPreview, savedMessage.canvasPreview, savedMessage.already_sent ? null : preview); }
        catch { /* The saved thumbnail can still be fetched on demand. */ }
      }
      dialog.close();
    } catch (error) { leaseWarning = error.message; }
    finally {
      saving = false;
      bar.inert = false;
      dialog.querySelector("header").inert = false;
      update();
    }
  }
  async function cancel() {
    if (cancelMode) return cancelMode();
    if (!saving && (!(busy() || changed()) || await confirmDiscardChanges())) dialog.close();
  }
  dialog.oncancel = e => { e.preventDefault(); cancel(); };
  app.append(dialog);
  dialog.showModal();
  const resize = new ResizeObserver(draw);
  resize.observe(stage);
  const tick = creating ? null : setInterval(() => { if (!saving) renew(); }, 5000);
  if (!creating) window.addEventListener("pagehide", event => {
    if (event.persisted || saving || savedMessage) return;
    fetch(pb.buildURL("/api/huddle/canvas-release"), {
      method:"POST", keepalive:true, headers:{"Content-Type":"application/json", Authorization:pb.authStore.token},
      body:JSON.stringify(session),
    }).catch(() => {});
  },{signal});
  const close = () => dialog.close();
  route.addEventListener("abort",close,{once:true});
  const guard = async () => { await cancel(); return false; };
  guard.hasChanges = () => dialog.open;
  setNavigationGuard(guard);
  dialog.onclose = async () => {
    cancelMode?.();
    route.removeEventListener("abort",close);
    if (!route.aborted) setNavigationGuard(undefined);
    clearInterval(tick);
    clearTimeout(noticeTimer);
    resize.disconnect();
    controller.abort();
    dialog.remove();
    if (!creating && !savedMessage) await release();
    if (route.aborted) return;
    if (!creating) refresh();
    else if (savedMessage) refresh(mapPocketBaseMessage(savedMessage));
  };
  update();
}
