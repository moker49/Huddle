// Loaded by the loopback Node service, outside PocketBase's transaction and JS runtime.
const dns = require("node:dns").promises;
const net = require("node:net");
const sharp = require("sharp");
const maxSourceBytes = 16 * 1024 * 1024;
const maxThumbnailBytes = 30 * 1024;
const imageTypes = ["image/jpeg","image/png","image/webp","image/gif"];

// These are untrusted remote files. Only enable raster decoders for supported buffers.
sharp.block({operation:["VipsForeignLoad"]});
sharp.unblock({operation:["VipsForeignLoadJpegBuffer","VipsForeignLoadPngBuffer",
  "VipsForeignLoadWebpBuffer","VipsForeignLoadNsgifBuffer"]});

async function thumbnail(source) {
  if (source.length > maxSourceBytes) throw Error("Source image too large");
  const {data,info} = await sharp(source,{limitInputPixels:48_000_000,pages:1})
    .autoOrient().resize(320,320,{fit:"inside",withoutEnlargement:true})
    .timeout({seconds:2}).raw().toBuffer({resolveWithObject:true});
  // Decode once. Only high-detail images need another encoding pass.
  for (const [size,quality] of [[320,78],[320,58],[240,55],[176,45],[128,42]]) {
    const result = await sharp(data,{raw:{width:info.width,height:info.height,channels:info.channels}})
      .resize(size,size,{fit:"inside",withoutEnlargement:true})
      .webp({quality,alphaQuality:75,effort:3}).toBuffer();
    if (result.length <= maxThumbnailBytes) return "data:image/webp;base64," + result.toString("base64");
  }
  throw Error("Thumbnail too large");
}

// Bound simultaneous source downloads and decodes independently of HTML requests.
const slots = [Promise.resolve(),Promise.resolve()];
let nextSlot = 0;
function fetchThumbnail(url) {
  const signal = AbortSignal.timeout(5500);
  const slot = nextSlot;
  nextSlot = (nextSlot+1) % slots.length;
  const job = slots[slot].then(async () => {
    signal.throwIfAborted();
    const source = await read(url,signal,true);
    signal.throwIfAborted();
    return thumbnail(source);
  });
  slots[slot] = job.catch(() => {});
  return job;
}

function publicAddress(address) {
  if (!net.isIPv4(address)) return false;
  const [a,b,c] = address.split(".").map(Number);
  return a > 0 && a < 224 && a !== 10 && a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113);
}

function pageUrl(input, base) {
  const url = new URL(input, base);
  if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password ||
      url.href.length > 2048 || !url.hostname.includes(".") || net.isIP(url.hostname) ||
      url.hostname.includes(":") || /\.(local|internal|localhost|home|lan)\.?$/.test(url.hostname))
    throw Error("Unsupported link");
  url.hash = "";
  return url;
}

async function read(url, signal, image = false, redirects = 3) {
  // Revalidate every redirect and image, pin the connection to the checked address.
  const address = (await dns.resolve4(url.hostname)).find(publicAddress);
  if (!address || signal.aborted) throw Error("Unavailable");
  const transport = require(url.protocol === "https:" ? "node:https" : "node:http");
  const res = await new Promise((resolve, reject) => {
    transport.get(url, {
      signal, agent: false, family: 4, autoSelectFamily: false,
      lookup: (_, options, cb) => cb(null, address, 4),
      headers: { "User-Agent":"HuddleLinkPreview/1.0", Accept: image ? imageTypes.join(",") : "text/html" },
    }, resolve).on("error", reject);
  });
  try {
    if (redirects && [301,302,303,307,308].includes(res.statusCode) && res.headers.location)
      return read(pageUrl(res.headers.location, url), signal, image, redirects-1);
    const type = res.headers["content-type"]?.split(";")[0].trim().toLowerCase();
    if (res.statusCode !== 200 || (image ? !imageTypes.includes(type) : type !== "text/html"))
      throw Error("Unsupported response");
    const limit = image ? maxSourceBytes : 384 * 1024;
    if (image && Number(res.headers["content-length"]) > limit) throw Error("Source image too large");
    const chunks = [];
    let size = 0;
    for await (const chunk of res) {
      size += chunk.length;
      if (size > limit) {
        if (image) throw Error("Source image too large");
        break;
      }
      chunks.push(chunk);
      if (!image && /<\/head>/i.test(chunk.toString())) break;
    }
    const data = Buffer.concat(chunks);
    return image ? data : { html: data.toString(), url };
  } finally { res.destroy(); }
}

function decode(value) {
  const named = { amp:"&", quot:'"', apos:"'", lt:"<", gt:">", nbsp:" ", ndash:"–", mdash:"—", rsquo:"’" };
  return value.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, key) => {
    if (!key.startsWith("#")) return Object.hasOwn(named,key) ? named[key] : all;
    const n = key[1].toLowerCase() === "x" ? parseInt(key.slice(2),16) : Number(key.slice(1));
    return n <= 0x10ffff ? String.fromCodePoint(n) : "";
  }).replace(/\s+/g," ").trim();
}

function metadata(html) {
  const head = html.split(/<\/head>|<body\b/i,1)[0].replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,"");
  const fields = new Map();
  for (const [tag] of head.matchAll(/<meta\b[^<>]{1,4096}>/gi)) {
    const attrs = new Map();
    for (const [,name,a,b,c] of tag.matchAll(/\s(property|name|content)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi))
      attrs.set(name.toLowerCase(), a ?? b ?? c);
    const key = (attrs.get("property") || attrs.get("name"))?.toLowerCase();
    if (key && !fields.has(key)) fields.set(key,decode(attrs.get("content") || ""));
  }
  const title = fields.get("og:title") || fields.get("twitter:title") || decode(head.match(/<title\b[^>]*>([^<]*)/i)?.[1] || "");
  if (!title) return null;
  return {
    title: title.slice(0,160),
    description: (fields.get("og:description") || fields.get("description") || fields.get("twitter:description") || "").slice(0,280),
    image: fields.get("og:image") || fields.get("twitter:image"),
  };
}

async function generate(url) {
  const page = await read(url, AbortSignal.timeout(4000));
  const data = metadata(page.html);
  if (data?.image) {
    try { data.image = await fetchThumbnail(pageUrl(data.image,page.url)); }
    catch { delete data.image; }
  }
  return data;
}

function previewGenerator(load = generate) {
  const users = new Map();
  let active = 0;
  return async (input, user) => {
    const url = pageUrl(input);
    const minute = Math.floor(Date.now() / 60000);
    const count = users.get(user);
    if (active >= 12 || (count?.minute === minute && count.n >= 30)) return null;
    if (users.size >= 2048) users.delete(users.keys().next().value);
    users.set(user,{minute, n:count?.minute === minute ? count.n+1 : 1});
    active++;
    try { return await load(url); }
    catch { return null; }
    finally { active--; }
  };
}
const preview = previewGenerator();
function handlePreview(req, res) {
  let body = '';
  req.setEncoding('utf8');
  req.on('data', chunk => { body += chunk; if (body.length > 16384) req.destroy(); });
  req.on('end', async () => {
    let result = null;
    try {
      const { url, user } = JSON.parse(body);
      result = await preview(url, user);
    } catch { /* A failed preview leaves a normal link. */ }
    res.writeHead(200, { 'content-type':'application/json' });
    res.end(JSON.stringify({ preview:result }));
  });
}
module.exports = { thumbnail, handlePreview, previewGenerator, metadata, publicAddress, pageUrl };
