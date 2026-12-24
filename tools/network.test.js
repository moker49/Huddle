import assert from "node:assert/strict";
import { test } from "node:test";
import { networkHandler, trustedNetworks } from "./network.js";

const network = { address: "192.168.1.2", subnet: "192.168.1.0", prefix: 24 };
const host = network.address + ":8081";
const serve = networkHandler(network, new Map([["/index.html", "Huddle"]]));

function status(url, options = {}) {
  let code;
  const handler = options.handler ?? serve;
  handler(
    {
      url,
      method: options.method || "GET",
      headers: { host, ...options.headers },
      socket: { remoteAddress: options.source || "192.168.1.32" },
    },
    {
      writeHead(value) {
        code = value;
        return this;
      },
      end() {},
    },
  );
  return code;
}

test("drawer destinations support direct loads and refreshes", () => {
  for (const path of ["/", "/profile", "/network", "/abandoned-huddles", "/notifications"]) {
    assert.equal(status(path), 200, path);
  }
});

test("network listeners accept only the configured subnet, host and browser origin", () => {
  assert.equal(status("/"), 200);
  assert.equal(status("/topics/new"), 200);
  assert.equal(status("/", { source: "192.168.2.32" }), 403);
  assert.equal(status("/", { headers: { host: "localhost:8081" } }), 403);
  assert.equal(
    status("/api/huddle/profile", { method: "POST", headers: { origin: "https://example.com" } }),
    403,
  );
});

test("Tailscale accepts this host's names and IP with matching browser origins", () => {
  const tail = trustedNetworks.find((n) => n.name === "Tailscale");
  const handler = networkHandler(tail, new Map([["/index.html", "Huddle"]]));
  const check = (host, origin, source = "100.100.10.5") =>
    status("/auth", { handler, source, headers: { host, origin } });
  assert.equal(check("home:8081"), 200);
  assert.equal(check("HOME:8081", "http://home:8081"), 200);
  assert.equal(check("home.tail794165.ts.net:8081", "http://home.tail794165.ts.net:8081"), 200);
  assert.equal(check(tail.address + ":8081"), 200);
  assert.equal(check("home:8081", "http://" + tail.address + ":8081"), 403);
  assert.equal(check("home:8081", undefined, "192.168.1.32"), 403);
  assert.equal(check("home:8080"), 403);
  assert.equal(check("home.example.com:8081"), 403);
  assert.equal(status("/", { headers: { host: "home:8081" } }), 403);
});

test("the network app excludes PocketBase administration, generic records and development files", () => {
  for (const path of [
    "/_/",
    "/api/collections/users/records",
    "/api/settings",
    "/api/health",
    "/.env",
    "/backend/pb_data/data.db",
    "/@vite/client",
    "/src/web/main.js",
  ]) {
    assert.equal(status(path), 404, path);
  }
  assert.equal(status("/api/collections/_superusers/auth-with-password", { method: "POST" }), 404);
});
