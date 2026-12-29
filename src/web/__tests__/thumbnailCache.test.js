import test from "node:test";
import assert from "node:assert/strict";
import { createThumbnailCache } from "../thumbnailCache.js";

function setup(t, limits) {
  const cache = createThumbnailCache(limits);
  const previous = globalThis.Image;
  globalThis.Image = class { async decode() {} };
  t.after(() => {
    cache.clear();
    if (previous) globalThis.Image = previous;
    else delete globalThis.Image;
  });
  return cache;
}

test("opening a chat shares the pending download and retains decoded thumbnails across token expiry", async t => {
  const cache = setup(t);
  let calls = 0;
  const download = () => { calls++; return new Blob(["preview"]); };
  const pending = cache.load("a", download);
  assert.equal(cache.load("a", download), pending);
  const entry = await pending;
  const later = Date.now() + 125000;
  t.mock.method(Date, "now", () => later);
  assert.equal(await cache.load("a", download), entry);
  assert.equal(entry.image.src, entry.url);
  assert.equal(calls, 1);
});

test("eviction respects recency, byte and item limits and releases URLs", async t => {
  const cache = setup(t, { maxEntries: 2, maxBytes: 4 });
  const revoke = t.mock.method(URL, "revokeObjectURL");
  const load = key => cache.load(key, () => new Blob([key]));
  await load("a");
  const b = await load("b");
  cache.get("a");
  await load("c");
  assert.equal(revoke.mock.calls[0].arguments[0], b.url);
  assert.equal(cache.get("b"), undefined);
  await load("dddd");
  assert.equal(cache.get("a"), undefined);
  assert.equal(cache.get("c"), undefined);
  assert.equal(await load("large"), undefined);
  assert.ok(cache.get("dddd"));
});

test("a late download cannot overwrite the next account's entry and failures can retry", async t => {
  const cache = setup(t);
  let finish;
  const stale = cache.load("a", () => new Promise(resolve => { finish = resolve; }));
  await Promise.resolve();
  cache.clear();
  await assert.rejects(cache.load("a", () => { throw Error("offline"); }));
  const fresh = await cache.load("a", () => new Blob(["new"]));
  finish(new Blob(["old"]));
  assert.equal(await stale, undefined);
  assert.equal(cache.get("a"), fresh);
});

test("replacing a remix retires both cached and pending revisions", async t => {
  const cache = setup(t);
  const load = id => cache.load(id, () => new Blob([id]));
  await load("old");
  cache.remove("old");
  assert.equal(cache.get("old"), undefined);
  const pending = load("previous");
  cache.remove("previous");
  const current = await load("current");
  assert.equal(await pending, undefined);
  assert.equal(cache.get("current"), current);
});
