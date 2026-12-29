import test from "node:test";
import assert from "node:assert/strict";
import { messageService, chatPageSize } from "../messageService.js";
import { pb, request, subscribe } from "../pocketbase.js";

test("visible chat prefetch shares the open request and only refreshes affected huddles", async t => {
  const fetched = [];
  let release, membershipChanged;
  const waiting = new Promise(resolve => { release = resolve; });
  t.mock.method(pb, "send", async (path, options) => {
    const { topicId, limit } = options.body;
    if (path === "/api/huddle/send") return {};
    assert.equal(path, "/api/huddle/messages");
    assert.equal(limit, chatPageSize + 1);
    fetched.push(topicId);
    await waiting;
    return [{ id: "unread", huddle_id: topicId, is_unread: true, kind: "user" }];
  });
  t.mock.method(pb, "collection", () => ({
    subscribe(_, handler) { membershipChanged = handler; },
  }));
  subscribe(() => {});
  const warm = id => messageService.prefetchChat(id);
  const pending = warm("a");
  const opened = messageService.listMessagePage("a", { limit: chatPageSize });
  release();
  await pending;
  assert.equal((await opened).messages[0].isUnread, true);
  const warmVisible = async () => { for (const id of ["a", "b", "c"]) await warm(id); };
  await warmVisible();
  assert.deepEqual(fetched, ["a", "b", "c"]);
  assert.equal(messageService.cachedChatMessages("b")[0].isUnread, true);
  membershipChanged({ action: "update", record: { topic: "b", status: "active" } });
  assert.deepEqual(messageService.cachedChatMessages("b"), []);
  await warmVisible();
  assert.deepEqual(fetched.splice(3), ["b"]);
  await request("send", { topicId: "a", linkedTopics: ["c"] });
  await warmVisible();
  assert.deepEqual(fetched.splice(3), ["a", "c"]);
});
