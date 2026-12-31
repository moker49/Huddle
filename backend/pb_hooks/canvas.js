// Called inside the authenticated huddle transaction. Only the editor gets the lease token.
module.exports = function canvas({db, row, action, input, thumbnail, me, name, check, checkUploadSize, one, notify, message}) {
  // Only send can supply a freshly inserted row. Existing messages require a lease.
  const creating = action === "send";
  const maxScale = 20;
  const leaseMs = 15000;
  const author = row.getString("author");
  const revision = row.getInt("canvasRevision");
  const lease = JSON.parse(row.getString("canvasLease") || "null");
  const active = lease && lease.until > Date.now();
  const owns = lease && lease.person === me && lease.token === input.token;
  function release() {
    row.set("canvasLease", "");
    db.save(row);
    notify();
  }
  if (action === "canvas-release") {
    if (owns) release();
    return { released: !!owns };
  }
  check(!row.getString("deleted") && !row.getString("activity") && !row.getString("galleryRoot") &&
    !one("messages", "galleryRoot={:id}", {id:row.id}), "This message cannot be decorated.");
  if (action === "canvas-open") {
    check(!active, active ? lease.name + " is editing this canvas." : "Canvas busy.");
    if (input.revision !== undefined) check(input.revision === revision, "The canvas has changed. Your draft cannot overwrite it.");
    const original = message(row);
    const photo = original.attachments[0];
    check(original.attachments.length <= 1 && (!photo || (photo.type === "photo" && !/\.gif$/i.test(photo.original) && (!photo.expired || original.canvas))) &&
      (photo || original.body || original.canvas?.length), "Choose a canvas, text message or single photo.");
    const token = $security.randomString(40);
    row.set("canvasLease", JSON.stringify({person:me, name, token, until:Date.now()+leaseMs}));
    db.save(row);
    notify();
    return {token, revision, maxScale, message:original};
  }
  check(creating || (owns && input.revision === revision), "Canvas changed or taken over. Reopen it to edit the latest version.");
  // An expired token can only renew if no other session has claimed the canvas.
  if (action === "canvas-renew") {
    lease.until = Date.now()+leaseMs;
    row.set("canvasLease", JSON.stringify(lease));
    db.save(row);
    if (!active) notify();
    return {until:lease.until};
  }
  check(creating || (action === "canvas-save" && active), "Editing session expired. Reconnect and try again.");
  const old = JSON.parse(row.getString("canvasData") || "[]");
  const layers = input.layers;
  check(Array.isArray(layers) && layers.length > 0 && layers.length <= 32, "Use 1 to 32 layers.");
  const bases = [];
  if (row.getString("body")) bases.push("body");
  if (one("media","message={:id}",{id:row.id})) bases.push("photo");
  const previous = new Map(old.map(layer => [layer.id, layer]));
  const seen = new Set();
  const uploads = [];
  // Copies share a single stored image. Only reuse files owned by this editor
  // in this canvas, including uploads already bound earlier in this save.
  const images = new Map();
  for (const layer of old) {
    if (layer.owner === me && layer.file) images.set(layer.file.id, layer.file);
  }
  const result = layers.map(l => {
    check(l && typeof l.id === "string" && !seen.has(l.id), "Invalid layer.");
    seen.add(l.id);
    const prior = previous.get(l.id);
    const base = bases.includes(l.id);
    const owner = base ? author : prior ? prior.owner : me;
    const layer = {id:l.id, owner, name:base ? row.getString("authorName") : prior ? prior.name : name};
    for (const key of ["x","y","scale","angle"]) {
      check(Number.isFinite(l[key]) && Math.abs(l[key]) <= 4096, "Invalid position.");
      layer[key] = l[key];
    }
    for (const key of ["flipX","flipY"]) {
      check(l[key] === undefined || typeof l[key] === "boolean", "Invalid reflection.");
      if (l[key] ?? prior?.[key]) layer[key] = true;
    }
    const opacity = l.opacity === undefined ? prior?.opacity ?? 100 : l.opacity;
    check(Number.isInteger(opacity) && opacity >= 0 && opacity <= 100 && opacity % 10 === 0, "Invalid opacity.");
    if (opacity !== 100) layer.opacity = opacity;
    check(l.scale >= 0.1 && l.scale <= maxScale, "Invalid scale.");
    if (!base) {
      check(/^[a-zA-Z0-9-]{8,64}$/.test(l.id), "Invalid layer ID.");
      if (prior?.source || l.source) {
        check(!l.file && bases.includes(l.source) && (prior ? prior.source === l.source : author === me),
          "Cannot copy this original layer.");
        layer.source = l.source;
      } else if (prior?.file || l.file) {
        if (prior ? prior.drawing : l.drawing === true) layer.drawing = true;
        if (prior) {
          check(prior.file && prior.file.id === l.file?.id, "Cannot replace a saved image.");
          layer.file = prior.file;
        } else if (images.has(l.file.id)) {
          layer.file = images.get(l.file.id);
        } else {
          const file = one("media", "id={:id} && owner={:me} && topic={:topic} && message=''",
            {id:l.file.id, me, topic:row.getString("topic")});
          check(file && file.getString("original") && file.getString("kind")==="photo" && !/\.gif$/i.test(file.getString("original")), "Image unavailable.");
          uploads.push(file);
          // Separate from the original gallery, but included in media retention and access rules.
          file.set("message","canvas:"+row.id);
          db.save(file);
          layer.file = {id:file.id, original:file.getString("original"),width:file.getInt("width"),height:file.getInt("height")};
          if (file.getString("strokes")) layer.file.strokes = file.getString("strokes");
          images.set(file.id, layer.file);
        }
        if (layer.file.strokes) layer.drawing = true;
      } else {
        check(typeof l.text === "string" && l.text.trim() && l.text.length <= 500, "Enter up to 500 characters.");
        layer.text = l.text;
        const color = l.color ?? prior?.color;
        if (color != null) {
          check(typeof color === "string" && /^#[0-9a-fA-F]{6}$/.test(color), "Invalid text color.");
          layer.color = color;
        }
      }
    }
    if (owner !== me) {
      const locked = prior || {x:0,y:0,scale:1,angle:0};
      check(["x","y","angle","scale","flipX","flipY","opacity","source","text","color"].every(key => locked[key] === layer[key]), "Only the layer creator can change it.");
    }
    return layer;
  });
  if (creating) {
    check(uploads.length <= 30, "Choose up to 30 photos per message.");
    checkUploadSize(uploads);
  }
  check(bases.every(id => seen.has(id)), "Original content cannot be removed.");
  const fixed = list => list.filter(l => l.owner !== me && seen.has(l.id)).map(l => l.id);
  const initial = bases.map(id => ({id,owner:author}));
  check(JSON.stringify(fixed(old.length ? old : initial)) === JSON.stringify(fixed(result)), "Cannot reorder other members' layers.");
  const retainedImages = new Set(result.map(layer => layer.file?.id));
  for (const layer of old) {
    if (seen.has(layer.id)) continue;
    check(author === me || layer.owner === me, "Cannot delete this layer.");
    if (layer.file && !retainedImages.has(layer.file.id)) {
      const file = one("media","id={:id} && message={:key}",{id:layer.file.id,key:"canvas:"+row.id});
      if (file) db.delete(file);
    }
  }
  const pristine = result.length === bases.length && result.every((l,i) =>
    l.id === bases[i] && !l.x && !l.y && !l.angle && l.scale === 1 && !l.flipX && !l.flipY && l.opacity === undefined);
  // Replace the protected image in the same transaction as its source layers.
  const key = "remix:" + row.id;
  const priorPreview = one("media","message={:key}",{key});
  if (priorPreview) db.delete(priorPreview);
  if (!pristine && thumbnail) {
    const {width,height} = input.previewSize || {};
    check([width,height].every(n => Number.isInteger(n) && n > 0 && n <= 1080), "Invalid remix size.");
    const header = new Uint8Array(12);
    const reader = thumbnail.file.reader.open();
    try { reader.read(header); } finally { reader.close(); }
    const signature = String.fromCharCode(...header);
    const webp = signature.startsWith("RIFF") && signature.endsWith("WEBP");
    check(webp || signature.startsWith("\x89PNG\r\n\x1a\n"), "Invalid remix thumbnail.");
    thumbnail.file.name = "remix_" + $security.randomString(12) + (webp ? ".webp" : ".png");
    const file = new Record(db.findCollectionByNameOrId("media"));
    const extra = input.instant ? require(__hooks + "/previewTiers.js").attach(file,input.instant,thumbnail.warm) : 0;
    const fields = {topic:row.getString("topic"),owner:me,message:key,kind:"remix",width,height,
      bytes:thumbnail.file.size+extra,stamp:new Date().toISOString(),original:thumbnail.file};
    for (const field in fields) file.set(field,fields[field]);
    db.save(file);
  }
  row.set("canvasData", pristine ? "" : JSON.stringify(result));
  row.set("canvasRevision", revision+1);
  const storage = require(__hooks + "/mediaCleanup.js");
  storage.setAsset(row);
  release();
  storage.enforce(db,row.id);
  return message(row);
};
