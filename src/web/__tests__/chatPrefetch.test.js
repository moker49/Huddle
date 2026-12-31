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
  const fetched = [], prepared = [];
  let preloads = 0, release, finishPreviews;
  const previews = new Promise(resolve => { finishPreviews = resolve; });
  const schedule = watchVisibleChats(
    { querySelectorAll: () => current },
    { getBoundingClientRect: () => ({ bottom: 0 }) },
    controller.signal,
    async () => {
      preloads++;
      return {
        chatThumbnails: id => {
          prepared.push(id);
          return id === "f" ? ["f1", "f2", "f3", "f4"] : [id];
        },
        prefetchThumbnail: id => {
          fetched.push("thumbnails:" + id);
          return previews;
        },
      };
    },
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
  release();
  await new Promise(resolve => setImmediate(resolve));
  const first = ["thumbnails:f1", "thumbnails:f2", "thumbnails:f3"];
  assert.deepEqual(prepared, ["f"]);
  assert.deepEqual(fetched, ["a", "d", "f", "g"]);
  release();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(prepared, ["f","g"]);
  assert.deepEqual(fetched.slice(4), first);
  finishPreviews();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(fetched.splice(4), [...first, "thumbnails:f4", "thumbnails:g"]);
  current = rows("h", "i");
  schedule();
  settle();
  controller.abort();
  release();
  await Promise.resolve();
  browser.dispatchEvent(new Event("scroll"));
  settle();
  assert.deepEqual(fetched, ["a", "d", "f", "g", "h"]);
  assert.equal(preloads, 1);
});
