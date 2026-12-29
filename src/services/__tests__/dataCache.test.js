import test from "node:test";
import assert from "node:assert/strict";
import { createDataCache } from "../dataCache.js";

test("cached reads return immediately and notify when revalidation changes data", async () => {
  const cache = createDataCache();
  cache.setScope("alice");
  const events = [];
  cache.onUpdate((action) => events.push(action));
  const first = await cache.read("topics", {}, async () => [{ name: "old" }]);
  first[0].name = "mutated locally";
  let finish;
  const slow = () => new Promise((resolve) => { finish = resolve; });
  assert.deepEqual(await cache.read("topics", {}, slow), [{ name: "old" }]);
  await Promise.resolve();
  finish([{ name: "new" }]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(events, ["topics"]);
  assert.deepEqual(await cache.read("topics", {}, async () => [{ name: "new" }]), [{ name: "new" }]);
});

test("account changes and invalidation prevent old requests repopulating the cache", async () => {
  const cache = createDataCache();
  cache.setScope("alice");
  let finish;
  const old = cache.read("profile", {}, () => new Promise((resolve) => { finish = resolve; }));
  await Promise.resolve();
  cache.setScope("bob");
  finish({ name: "Alice" });
  await old;
  assert.deepEqual(await cache.read("profile", {}, async () => ({ name: "Bob" })), { name: "Bob" });
  cache.invalidate();
  assert.deepEqual(await cache.read("profile", {}, async () => ({ name: "Updated" })), { name: "Updated" });
});

test("concurrent reads share a request and background errors preserve cached data", async () => {
  const cache = createDataCache();
  let calls = 0;
  const fetcher = async () => { calls++; return { count: 1 }; };
  const [first, second] = await Promise.all([cache.read("topics", {}, fetcher), cache.read("topics", {}, fetcher)]);
  first.count = 9;
  assert.equal(second.count, 1);
  assert.equal(cache.peek("topics", {}).count, 1);
  assert.equal(calls, 1);
  assert.deepEqual(await cache.read("topics", {}, async () => { throw Error("offline"); }), { count: 1 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(await cache.read("topics", {}, fetcher), { count: 1 });
});

test("targeted invalidation preserves unrelated data and ignores old matching requests", async () => {
  const cache = createDataCache();
  await cache.read("profile", {}, async () => ({ name: "Alice" }));
  let finish;
  const old = cache.read("topics", {}, () => new Promise((resolve) => { finish = resolve; }));
  await Promise.resolve();
  cache.invalidate(["topics"]);
  finish([{ title: "old" }]);
  await old;
  assert.deepEqual(await cache.read("topics", {}, async () => [{ title: "new" }]), [{ title: "new" }]);
  assert.deepEqual(await cache.read("profile", {}, async () => ({ name: "Changed" })), { name: "Alice" });
});
