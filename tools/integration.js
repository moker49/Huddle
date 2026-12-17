import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import PocketBase from "pocketbase";
import { startBackend } from "./server.js";

const dir = await mkdtemp(join(tmpdir(), "huddle-test-"));
const port = 18091;
const server = await startBackend(port, dir);
const url = "http://127.0.0.1:" + port;
const request = (pb, action, body = {}) =>
  pb.send("/api/huddle/" + action, { method: "POST", body });
async function register(name) {
  const pb = new PocketBase(url);
  const tag = "@" + name,
    password = randomUUID();
  await pb.collection("users").create({ tag, password, passwordConfirm: password });
  await pb.collection("users").authWithPassword(tag, password);
  await assert.rejects(pb.collection("users").authWithPassword(name + "@example.com", password), {
    status: 400,
  });
  await pb.collection("users").authWithPassword(tag, password);
  await pb.collection("users").authRefresh();
  const profile = await request(pb, "save-profile", { displayName: name, tag: "@" + name });
  assert.equal(profile.id, pb.authStore.record.id);
  return { pb, password, id: profile.id, call: (action, data) => request(pb, action, data) };
}
try {
  const a = await register("alex"),
    b = await register("cam"),
    c = await register("lee");
  await assert.rejects(request(new PocketBase(url), "topics"), { status: 401 });
  await assert.rejects(c.call("save-profile", { displayName: "Lee", tag: "@CAM" }), {
    status: 400,
  });
  const contact = await a.call("add-contact", { identifier: "@cam" });
  assert.equal(contact.id, b.id);
  assert.equal(contact.email, undefined);
  assert.equal((await b.call("contacts"))[0].id, a.id);
  const t = await a.call("create-topic", { title: "Plans", icon: "chat", memberIds: [b.id] });
  const topicId = t.id;
  assert.equal(t.icon, "chat");
  assert.equal((await c.call("topic", { topicId })).topic, null);
  assert.equal((await b.call("topic", { topicId })).topic.id, topicId);
  assert.equal((await b.call("topics"))[0].id, topicId);
  assert.deepEqual(await c.call("topics"), []);
  await assert.rejects(c.call("messages", { topicId }), { status: 403 });
  await assert.rejects(c.call("rejoin", { topicId }), { status: 403 });
  await assert.rejects(c.pb.collection("messages").getFullList(), { status: 403 });
  await assert.rejects(c.pb.collection("memberships").create({ topic: topicId, person: c.id }), {
    status: 403,
  });
  assert.deepEqual(await c.pb.collection("memberships").getFullList(), []);
  await assert.rejects(c.pb.collection("profiles").getFullList(), { status: 403 });
  await assert.rejects(c.pb.collection("users").getOne(a.id), { status: 404 });
  await assert.rejects(c.call("pin-topic", { topicId, pinned: true }), { status: 403 });
  await assert.rejects(a.call("update-topic", { topicId, title: "Invalid", memberIds: [c.id] }), {
    status: 400,
  });
  assert.equal((await a.call("topic", { topicId })).topic.title, "Plans");
  const firstPage = await b.call("messages", { topicId });

  const m = await a.call("send", { topicId, body: "Hello", authorId: c.id });
  // A message sent after loading the feed but before marking it read stays unread.
  await b.call("read", { topicId, messageId: firstPage.at(-1).id });
  assert.equal(m.author_id, a.id);
  const messageId = m.id;
  assert.equal((await b.call("topics"))[0].unreadCount, 1);
  assert.equal((await b.call("messages", { topicId })).at(-1).is_unread, true);
  await b.call("read", { topicId, messageId });
  assert.equal((await b.call("topics"))[0].unreadCount, 0);
  await assert.rejects(b.call("edit", { topicId, messageId, body: "fake" }), { status: 403 });
  await assert.rejects(b.call("delete-message", { topicId, messageId }), { status: 403 });
  assert.equal((await a.call("edit", { topicId, messageId, body: "Edited" })).body, "Edited");
  const reply = await b.call("send", { topicId, body: "Reply", replyToMessageId: messageId });
  assert.equal(reply.reply_to_message_id, messageId);
  assert.equal(
    (await b.call("messages", { topicId, limit: 1, beforeId: reply.id }))[0].id,
    messageId,
  );
  assert.equal((await b.call("messages", { topicId, limit: 1, messageId }))[0].id, messageId);
  await b.call("pin-topic", { topicId, pinned: true });
  assert.equal((await a.call("topics"))[0].isPinned, false);
  assert.equal((await b.call("topics"))[0].isPinned, true);
  await a.call("pin-message", { topicId, messageId });
  assert.equal((await b.call("topics"))[0].pinnedMessageId, messageId);
  await a.call("delete-message", { topicId, messageId });
  assert.equal((await b.call("topics"))[0].pinnedMessageId, "");
  assert.equal(
    (await b.call("messages", { topicId })).find((row) => row.id === messageId).body,
    "",
  );
  await b.call("leave", { topicId });
  await assert.rejects(b.call("messages", { topicId }), { status: 403 });
  assert.equal((await b.call("abandoned"))[0].id, topicId);
  await b.call("rejoin", { topicId });
  assert.ok((await b.call("messages", { topicId })).length);
  await a.call("add-contact", { identifier: "@lee" });
  await a.call("update-topic", { topicId, title: "New plans", memberIds: [c.id] });
  await assert.rejects(b.call("rejoin", { topicId }), { status: 403 });
  await assert.rejects(b.call("messages", { topicId }), { status: 403 });
  assert.equal((await c.call("topics"))[0].title, "New plans");
  const other = await a.call("create-topic", { title: "Other", memberIds: [b.id] });
  await assert.rejects(
    a.call("send", { topicId: other.id, body: "bad", replyToMessageId: reply.id }),
    { status: 400 },
  );
  await c.call("save-profile", { displayName: "Lee", tag: "@newlee", phoneNumber: "#5550000021" });
  await c.pb.collection("users").authWithPassword("@newlee", c.password);
  assert.equal((await c.call("topics"))[0].id, topicId);
  assert.equal((await a.call("add-contact", { identifier: "#5550000021" })).id, c.id);
  await assert.rejects(
    b.call("save-profile", { displayName: "Cam", tag: "@cam", phoneNumber: "#5550000021" }),
    { status: 400 },
  );
  const ghost = await a.call("add-contact", { identifier: "#12345678901234" });
  assert.ok(ghost.id.startsWith("ghost:"));
  const anotherGhost = await a.call("add-contact", { identifier: "#987654321" });
  assert.notEqual(ghost.id, anotherGhost.id);
  const ghostTopic = await a.call("create-topic", { title: "Ghost", memberIds: [ghost.id] });
  await a.call("send", { topicId: ghostTopic.id, body: "Welcome" });
  await b.call("save-profile", { displayName: "Cam", tag: "@cam", phoneNumber: "#12345678901234" });
  assert.ok((await b.call("topics")).some((t) => t.id === ghostTopic.id));
  assert.ok(
    (await b.call("messages", { topicId: ghostTopic.id })).some((m) => m.body === "Welcome"),
  );
  assert.ok((await a.call("contacts")).some((p) => p.id === b.id));
  assert.ok(!(await a.call("contacts")).some((p) => p.id === ghost.id));
  console.log("PocketBase integration checks passed with three independent accounts.");
} catch (error) {
  console.error(
    error.status,
    JSON.stringify(error.response) ?? error.message,
    error.url,
    error.stack?.split("\n").slice(-3),
  );
  process.exitCode = 1;
} finally {
  const done = once(server, "exit");
  server.kill();
  await done;
  await rm(dir, { recursive: true, force: true });
}
