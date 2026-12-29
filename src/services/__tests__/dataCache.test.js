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

test("prefetch shares a pending foreground read, skips warm pages and still revalidates on open", async () => {
  const cache = createDataCache();
  const body = { topicId: "a", limit: 51 };
  let calls = 0;
  const fetcher = async () => [{ id: ++calls }];
  const warming = cache.prefetch("messages", body, fetcher);
  const first = await cache.read("messages", body, fetcher);
  await warming;
  assert.deepEqual(first, [{ id: 1 }]);
  await cache.prefetch("messages", body, fetcher);
  assert.equal(calls, 1);
  assert.deepEqual(await cache.read("messages", body, fetcher), first);
  await cache.refresh("messages", body, fetcher);
  assert.equal(calls, 2);
  assert.deepEqual(cache.peek("messages", body), [{ id: 2 }]);
});

test("topic invalidation expires every affected page and global lists but preserves unrelated pending reads", async () => {
  const cache = createDataCache();
  const a = { topicId: "a" }, b = { topicId: "b" };
  cache.seed("topics", {}, []);
  for (const body of [a, b]) {
    cache.seed("topic", body, body);
    cache.seed("messages", body, []);
  }
  const pageA = { ...a, limit: 51 }, pageB = { ...b, limit: 51 };
  const old = cache.prefetch("messages", pageA, async () => [{ id: "old" }]);
  const other = cache.prefetch("messages", pageB, async () => [{ id: "other" }]);
  cache.invalidate(["topic", "topics", "messages"], ["a"]);
  await Promise.all([old, other, cache.prefetch("messages", pageA, async () => [{ id: "new" }])]);
  assert.equal(cache.peek("topics", {}), undefined);
  assert.equal(cache.peek("topic", a), undefined);
  assert.equal(cache.peek("messages", a), undefined);
  assert.deepEqual(cache.peek("topic", b), b);
  assert.deepEqual(cache.peek("messages", b), []);
  assert.deepEqual(cache.peek("messages", pageA), [{ id: "new" }]);
  assert.deepEqual(cache.peek("messages", pageB), [{ id: "other" }]);
});

test("a membership change also expires linked previews, including ones still loading", async () => {
  const cache = createDataCache();
  const linked = [{ attachments: [{ type: "huddle", id: "a" }] }];
  const b = { topicId: "b" }, c = { topicId: "c" }, d = { topicId: "d" };
  cache.seed("messages", b, linked);
  cache.seed("messages", d, [{ attachments: [{ type: "photo", id: "a" }] }]);
  const pending = cache.prefetch("messages", c, async () => linked);
  cache.invalidate(["messages"], ["a"], true);
  await pending;
  assert.equal(cache.peek("messages", b), undefined);
  assert.equal(cache.peek("messages", c), undefined);
  assert.ok(cache.peek("messages", d));
});

test("message snapshots are bounded and sign-out detaches pending prefetches", async () => {
  const cache = createDataCache({ maxMessagePages: 2, maxMessageChars: 100 });
  cache.setScope("alice");
  const a = { topicId: "a" }, b = { topicId: "b" }, c = { topicId: "c" };
  for (const body of [a, b, c]) await cache.prefetch("messages", body, async () => []);
  assert.equal(cache.peek("messages", a), undefined);
  assert.ok(cache.peek("messages", b));
  await cache.prefetch("messages", a, async () => [{ body: "x".repeat(101) }]);
  assert.equal(cache.peek("messages", a), undefined);
  const pending = cache.prefetch("messages", a, async () => [{ body: "private" }]);
  cache.setScope(null);
  await pending;
  for (const body of [a, b, c]) assert.equal(cache.peek("messages", body), undefined);
});
