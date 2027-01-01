import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

function worker(windows = []) {
  const handlers = {};
  const displayed = [];
  const badges = [];
  const clients = {
    matchAll: async () => windows,
    openWindow: async (path) => { clients.opened = path; },
  };
  const self = {
    addEventListener: (name, fn) => { handlers[name] = fn; },
    clients, location: { origin: "https://chat.example" },
    navigator: { setAppBadge: async (count) => badges.push(count) },
    registration: { showNotification: async (title, options) => displayed.push({ title, options }) },
  };
  runInNewContext(readFileSync("public/sw.js", "utf8"), { self, clients, URL });
  return { handlers, displayed, clients, badges };
}

async function fire(handler, data) {
  let pending;
  handler({ ...data, waitUntil: (promise) => { pending = promise; } });
  await pending;
}

test("push notifications group by huddle and suppress the visible huddle", async () => {
  const w = worker([{ visibilityState: "visible", url: "https://chat.example/topics/one" }]);
  await fire(w.handlers.push, { data: { json: () => ({ topicId: "one", body: "Plans · Alex", unreadCount: 5 }) } });
  assert.equal(w.displayed.length, 0);
  assert.deepEqual(w.badges, [5]);
  await fire(w.handlers.push, { data: { json: () => ({ topicId: "two", title: "Dinner", body: "Cam" }) } });
  assert.equal(w.displayed[0].options.tag, "huddle-two");
  assert.equal(w.displayed[0].title, "Dinner");
  assert.equal(w.displayed[0].options.body, "Cam");
  assert.equal(w.displayed[0].options.icon, "/notification-transparent.png");
  assert.equal(w.displayed[0].options.data.path, "/topics/two");
});

test("viewing other huddle destinations keeps chat notifications enabled", async () => {
  for (const destination of ["participation","media","pins","settings"]) {
    const w = worker([{visibilityState:"visible",url:"https://chat.example/topics/one/"+destination}]);
    await fire(w.handlers.push,{data:{json:() => ({topicId:"one",body:"New message"})}});
    assert.equal(w.displayed[0].options.tag,"huddle-one");
  }
});

test("notification click opens the huddle and does not navigate to an external path", async () => {
  const w = worker();
  await fire(w.handlers.notificationclick, { notification: { close() {}, data: { path: "/topics/abc123" } } });
  assert.equal(w.clients.opened, "/topics/abc123");
  await fire(w.handlers.notificationclick, { notification: { close() {}, data: { path: "//evil.example" } } });
  assert.equal(w.clients.opened, "/");
});

test("completion alerts open participation separately from unread messages", async () => {
  const w = worker();
  const data = {json:() => ({topicId:"abc123",participation:true})};
  await fire(w.handlers.push,{data});
  const notification = w.displayed[0].options;
  assert.equal(notification.tag,"huddle-abc123/participation");
  await fire(w.handlers.notificationclick,{notification:{close() {},data:notification.data}});
  assert.equal(w.clients.opened,"/topics/abc123/participation");
  const visible = worker([{visibilityState:"visible",url:"https://chat.example"+w.clients.opened}]);
  await fire(visible.handlers.push,{data});
  assert.equal(visible.displayed.length,0);
});
