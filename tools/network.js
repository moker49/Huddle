import { createServer, request } from "node:http";
import { BlockList } from "node:net";
import { networkInterfaces } from "node:os";
import { extname } from "node:path";
import { build } from "vite";

const port = 8081;
export const trustedNetworks = [
  { name: "LAN", address: "192.168.1.2", subnet: "192.168.1.0", prefix: 24 },
  {
    name: "Tailscale",
    address: "100.124.203.76",
    aliases: ["home", "home.tail794165.ts.net"],
    subnet: "100.64.0.0",
    prefix: 10,
  },
];

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".eot": "application/vnd.ms-fontobject",
};

function allowedApi(method, path) {
  if (/^\/api\/media\/[a-z0-9]+$/.test(path) || path === "/api/files/token") return method === "POST";
  if (/^\/api\/files\/media\/[a-z0-9]+\/[a-zA-Z0-9_.-]+$/.test(path)) return method === "GET";
  if (path === "/api/push/key") return method === "GET";
  if (/^\/api\/push\/(android|rotate|subscribe|unsubscribe)$/.test(path)) return method === "POST";
  if (path === "/api/register") return method === "POST";
  if (path === "/api/realtime") return method === "GET" || method === "POST";
  return (
    method === "POST" &&
    (/^\/api\/huddle\/[a-z-]+$/.test(path) ||
      /^\/api\/collections\/users\/(auth-with-password|auth-refresh)$/.test(path))
  );
}

// Forward only the headers used by the browser SDK. Stream realtime responses.
function api(req, res) {
  const headers = {};
  for (const key of [
    "authorization",
    "content-type",
    "content-length",
    "accept",
    "range",
    "last-event-id",
  ]) {
    if (req.headers[key]) headers[key] = req.headers[key];
  }
  const upstream = request(
    {
      hostname: "127.0.0.1",
      port: 8090,
      method: req.method,
      path: req.url,
      headers,
    },
    (response) => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
}

export function networkHandler(network, files) {
  const allowed = new BlockList();
  allowed.addSubnet(network.subnet, network.prefix);
  const hosts = new Set(
    [network.address, ...(network.aliases ?? [])].map((name) => name + ":" + port),
  );
  return (req, res) => {
    const host = req.headers.host?.toLowerCase();
    if (
      !allowed.check(req.socket.remoteAddress) ||
      !hosts.has(host) ||
      (req.headers.origin && req.headers.origin !== "http://" + host)
    ) {
      return res.writeHead(403).end();
    }
    let path = req.url.split("?")[0];
    if (allowedApi(req.method, path)) return api(req, res);
    if (/^\/(auth|profile|network|notifications|abandoned-huddles|topics\/[a-z0-9]+(\/settings)?)?$/.test(path)) {
      path = "/index.html";
    }
    if (!["GET", "HEAD"].includes(req.method) || !files.has(path)) {
      return res.writeHead(404).end();
    }
    res.writeHead(200, {
      "Content-Type": types[extname(path)],
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-cache",
    });
    res.end(files.get(path));
  };
}

export async function startNetwork() {
  const local = Object.values(networkInterfaces())
    .flat()
    .map((item) => item.address);
  // Never expose the repository, Vite development endpoints or arbitrary files in dist.
  const { output } = await build({ logLevel: "warn", build: { write: false } });
  const files = new Map();
  for (const asset of output) {
    if (
      asset.fileName === "index.html" ||
      (asset.fileName.startsWith("assets/") && types[extname(asset.fileName)])
    ) {
      files.set("/" + asset.fileName, asset.type === "chunk" ? asset.code : asset.source);
    }
  }
  const { readFile } = await import("node:fs/promises");
  files.set("/huddle.svg", await readFile("public/huddle.svg"));
  const servers = [];
  for (const network of trustedNetworks) {
    if (!local.includes(network.address)) {
      console.warn(network.name + " address unavailable. Restart after reconnecting.");
      continue;
    }
    const server = createServer(networkHandler(network, files));
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, network.address, resolve);
    });
    servers.push(server);
    console.log(network.name + " http://" + network.address + ":" + port);
    for (const alias of network.aliases ?? []) console.log("  http://" + alias + ":" + port);
  }
  return () => {
    for (const server of servers) {
      server.close();
      server.closeAllConnections();
    }
  };
}
