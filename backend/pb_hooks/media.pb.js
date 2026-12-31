routerAdd("POST", "/api/media/{topic}", (e) => {
  const topic = e.request.pathValue("topic");
  const owner = e.auth.getString("principal");
  if (!e.app.findRecordsByFilter("memberships", "topic={:topic} && person={:owner} && status='active'", "", 1, 0, {topic, owner}).length)
    throw new ForbiddenError("Huddle unavailable.");
  const files = e.findUploadedFiles("original");
  if (files.length !== 1) throw new BadRequestError("Select one file.");
  const file = files[0];
  const metadata = e.request.multipartForm.value;
  const document = metadata?.kind?.[0] === "file";
  const ext = document ? "bin" : mediaExtension(file);
  function mediaExtension(file) {
    const reader = file.reader.open();
    const header = new Uint8Array(32);
    try { reader.read(header); } finally { reader.close(); }
    const ascii = String.fromCharCode(...header);
    let ext;
    if (header[0] === 255 && header[1] === 216 && header[2] === 255) ext = "jpg";
    else if (ascii.startsWith("\x89PNG\r\n\x1a\n")) ext = "png";
    else if (/^GIF8[79]a/.test(ascii)) ext = "gif";
    else if (ascii.startsWith("RIFF") && ascii.slice(8,12) === "WEBP") ext = "webp";
    else if (ascii.slice(4,8) === "ftyp") {
      const brand = ascii.slice(8,12);
      if (/^(heic|heix|mif1|hevc|msf1)$/.test(brand)) ext = "heic";
      else if (/^avi[fs]$/.test(brand)) ext = "avif";
      else if (brand === "qt  ") ext = "mov";
      else if (/^(iso.|mp4.|M4V |avc1|3gp.)$/.test(brand)) ext = "mp4";
    } else if (ascii.startsWith("\x1a\x45\xdf\xa3") && ascii.includes("webm")) ext = "webm";
    return ext;
  }
  if (!ext) throw new BadRequestError("Unsupported photo or video format.");
  const video = ["mp4", "mov", "webm"].includes(ext);
  if (!file.size || file.size > (video || document ? 250 : 10) * 1048576) throw new BadRequestError("File too large.");
  file.name = "huddle_" + $security.randomString(12) + "." + ext;
  const record = new Record(e.app.findCollectionByNameOrId("media"));
  if (document) {
    const name = (metadata.displayName?.[0] || "").replace(/[\x00-\x1f\x7f/\\:*?"<>|\u202a-\u202e\u2066-\u2069]/g, "_").trim().replace(/[. ]+$/, "");
    if (!name || name.length > 255) throw new BadRequestError("Choose a shorter file name.");
    record.set("displayName", name);
  }
  // Keep the editable source out of history responses and the thumbnail cache.
  const source = metadata.strokes?.[0];
  let strokeBytes = 0;
  if (source) {
    if (ext !== "png" || source.length > 2 * 1048576) throw new BadRequestError("Invalid drawing size.");
    let data;
    try { data = JSON.parse(source); } catch { throw new BadRequestError("Invalid drawing."); }
    if (data?.version !== 1 || !Number.isFinite(data.scale) || data.scale < 0.01 || data.scale > 20 ||
        !Array.isArray(data.strokes) || !data.strokes.length || data.strokes.length > 10000 ||
        !data.strokes.every(s => s && typeof s.color === "string" && /^#[a-f0-9]{6}$/i.test(s.color) &&
          [2,5,9,14,22].includes(s.width) && Array.isArray(s.points) && s.points.length >= 2 &&
          s.points.length % 2 === 0 && s.points.every(n => Number.isFinite(n) && Math.abs(n) <= 10000))) {
      throw new BadRequestError("Invalid drawing.");
    }
    const strokes = $filesystem.fileFromBytes(source, "strokes.json");
    record.set("strokes", strokes);
    strokeBytes = strokes.size;
  }
  let preview;
  if (!document && e.request.multipartForm.file.preview) preview = e.findUploadedFiles("preview")[0];
  const instant = !document && metadata.instant?.[0];
  let previewBytes = 0;
  if (instant) {
    const detail = e.request.multipartForm.file.detail && e.findUploadedFiles("detail")[0];
    const longest = Math.max(Number(metadata.width?.[0]),Number(metadata.height?.[0]));
    const reusable = !video && ["jpg","png"].includes(ext) && longest <= 1080 && file.size <= 180*1024;
    if (!Number.isFinite(longest) || longest <= 0 ||
        (!preview && !(reusable && longest <= 360 && file.size <= 20*1024)) ||
        (!detail && longest > 360 && !reusable)) throw new BadRequestError("Missing preview.");
    previewBytes = require(__hooks + "/previewTiers.js").attach(record,instant,preview,detail);
  } else if (preview) {
    previewBytes = preview.size;
    preview.name = "preview_" + $security.randomString(12) + ".jpg";
    record.set("preview", preview);
  }
  for (const key of ["width", "height", "duration"]) {
    const value = Number(metadata?.[key]?.[0]);
    if (Number.isFinite(value) && value > 0 && value <= (key === "duration" ? 864000 : 65536))
      record.set(key, Math.round(value));
  }
  record.set("original", file);
  record.set("topic", topic);
  record.set("owner", owner);
  record.set("kind", document ? "file" : video ? "video" : "photo");
  record.set("bytes", file.size + previewBytes + strokeBytes);
  record.set("stamp", new Date().toISOString());
  e.app.runInTransaction(tx => {
    tx.save(record);
    require(__hooks + "/mediaCleanup.js").enforce(tx,record.id);
  });
  return e.json(200, {id: record.id, ...(document ? { name: record.getString("displayName") } : {}), type: record.getString("kind"), width: record.getInt("width"), height: record.getInt("height"), duration: record.getInt("duration"), original: record.getString("original"), ...require(__hooks + "/previewTiers.js").fields(record)});
}, $apis.requireAuth("users"), $apis.bodyLimit(252 * 1048576));

// Arbitrary attachments must never render as active content on Huddle's origin.
onFileDownloadRequest(e => {
  if (e.fileField?.name === "strokes") {
    const headers = e.requestEvent.response.header();
    headers.set("Content-Type", "application/json");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Content-Security-Policy", "sandbox; default-src 'none'");
  }
  if (e.record?.getString("kind") === "file") {
    if (e.requestInfo().query.download !== "1") throw new ForbiddenError("Download this attachment to view it.");
    e.servedName = e.record.getString("displayName");
    const headers = e.requestEvent.response.header();
    headers.set("Content-Type", "application/octet-stream");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Content-Security-Policy", "sandbox; default-src 'none'");
  }
  return e.next();
}, "media");

cronAdd("media-cleanup", "*/5 * * * *", () => {
  const storage = require(__hooks + "/mediaCleanup.js");
  $app.runInTransaction(tx => {
    storage.prune(tx);
    storage.enforce(tx);
  });
});
