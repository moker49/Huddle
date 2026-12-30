import test from "node:test";
import assert from "node:assert/strict";
import { createChatRefresh } from "../chatRefresh.js";
import { messageService, chatPageSize } from "../../services/messageService.js";
import { pb } from "../../services/pocketbase.js";

function setup(t, load, report = assert.fail) {
  const controller = new AbortController();
  const frames = new Map();
  let next = 0;
  globalThis.document = { hidden: true };
  globalThis.requestAnimationFrame = fn => { frames.set(++next, fn); return next; };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  t.after(() => {
    controller.abort();
    delete globalThis.document;
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  });
  function step() {
    const current = [...frames.values()];
    frames.clear();
    return Promise.all(current.map(fn => fn()));
  }
  return { controller, step, refresh: createChatRefresh(load, controller.signal, report) };
}

test("restoring a hidden chat consumes one fresh page despite a burst of updates", async t => {
  let requests = 0, page;
  t.mock.method(pb, "send", async path => {
    assert.equal(path, "/api/huddle/messages");
    return [{ id: String(++requests), huddle_id: "resume", kind: "user" }];
  });
  await messageService.prefetchChat("resume");
  const { refresh, step } = setup(t, async () => {
    page = await messageService.listMessagePage("resume", { limit: chatPageSize, fresh: true });
  });
  for (let i = 0; i < 100; i++) refresh();
  await step();
  assert.equal(requests, 1);
  document.hidden = false;
  for (let i = 0; i < 100; i++) refresh();
  await step();
  await step();
  assert.equal(requests, 2);
  assert.equal(page.messages[0].id, "2");
});

test("in-flight updates collapse to one follow-up and leaving cancels queued work", async t => {
  let calls = 0, release;
  const { controller, refresh, step } = setup(t, () => {
    if (++calls === 1) return new Promise(resolve => { release = resolve; });
  });
  document.hidden = false;
  refresh();
  const first = step();
  for (let i = 0; i < 100; i++) refresh();
  await step();
  assert.equal(calls, 1);
  release();
  await first;
  await step();
  assert.equal(calls, 2);
  refresh();
  controller.abort();
  await step();
  assert.equal(calls, 2);
});

test("a failed catch-up does not automatically retry queued events", async t => {
  const errors = [];
  const { refresh, step } = setup(t, async () => {
    refresh();
    throw Error("rate limited");
  }, error => errors.push(error.message));
  document.hidden = false;
  refresh();
  await step();
  await step();
  assert.deepEqual(errors, ["rate limited"]);
});
