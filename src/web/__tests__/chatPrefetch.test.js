import test from "node:test";
import assert from "node:assert/strict";
import { visibleTopicIds, watchVisibleChats } from "../chatPrefetch.js";

function rows(...ids) {
  return ids.map((topicId, i) => ({
    dataset: { topicId },
    getBoundingClientRect: () => ({ top: i * 60, bottom: (i + 1) * 60, height: 60 }),
  }));
}

test("visible rows exclude the sticky header and include partial rows in screen order", () => {
  const list = rows("above", "covered", "pinned", "active", "archived", "below");
  assert.deepEqual(visibleTopicIds(list, 120, 300), ["pinned", "active", "archived"]);
  assert.deepEqual(visibleTopicIds(list, 119, 241), ["covered", "pinned", "active", "archived"]);
  assert.deepEqual(visibleTopicIds([], 120, 300), []);
});

test("idle queue runs serially, replaces stale work and pauses for data saver, hidden tabs and navigation", async t => {
  const controller = new AbortController();
  const connection = new EventTarget();
  const browser = Object.assign(new EventTarget(), { innerHeight: 300 });
  const page = new EventTarget();
  for (const [key, value] of Object.entries({ navigator: { connection }, document: page, window: browser })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let current = rows("a", "b", "c");
  const fetched = [];
  let preloads = 0, release;
  const schedule = watchVisibleChats(
    { querySelectorAll: () => current },
    { getBoundingClientRect: () => ({ bottom: 0 }) },
    controller.signal,
    async () => { preloads++; },
    id => { fetched.push(id); return new Promise(resolve => { release = resolve; }); },
  );
  const settle = () => t.mock.timers.tick(500);
  connection.saveData = true;
  schedule();
  settle();
  assert.equal(preloads, 0);
  connection.saveData = false;
  connection.dispatchEvent(new Event("change"));
  settle();
  assert.deepEqual(fetched, ["a"]);
  current = rows("d", "e");
  schedule();
  settle();
  assert.deepEqual(fetched, ["a"]);
  release();
  await Promise.resolve();
  assert.deepEqual(fetched, ["a", "d"]);
  page.hidden = true;
  page.dispatchEvent(new Event("visibilitychange"));
  release();
  await Promise.resolve();
  settle();
  assert.deepEqual(fetched, ["a", "d"]);
  page.hidden = false;
  current = rows("f", "g");
  page.dispatchEvent(new Event("visibilitychange"));
  settle();
  controller.abort();
  release();
  await Promise.resolve();
  browser.dispatchEvent(new Event("scroll"));
  settle();
  assert.deepEqual(fetched, ["a", "d", "f"]);
  assert.equal(preloads, 1);
});
