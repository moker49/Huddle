import { test } from "node:test";
import assert from "node:assert/strict";
import { createOptimisticOutbox } from "../optimisticOutbox.js";

const tick = () => new Promise((resolve) => setImmediate(resolve));
test("failed messages stay between earlier and later messages after refresh and retry", () => {
  const outbox = createOptimisticOutbox(async () => {});
  const failed = outbox.enqueue("user", { topicId: "topic", body: "$#@", simulateFailure: true });
  const time = Date.parse(failed.createdAt);
  const before = { id: "before", createdAt: new Date(time - 1000).toISOString() };
  const after = { id: "after", createdAt: new Date(time + 1000).toISOString() };
  const history = [before, after];
  assert.deepEqual(outbox.merge("user", "topic", history), [before, failed, after]);
  outbox.retry(failed.id);
  assert.deepEqual(outbox.merge("user", "topic", history), [before, failed, after]);
});
test("sends render immediately, retain order, and reconcile server records", async () => {
  const releases = [];
  const outbox = createOptimisticOutbox((input) => new Promise((resolve) => releases.push(() => resolve({ id: input.body, topicId: input.topicId, body: input.body }))));
  outbox.enqueue("user", { topicId: "topic", body: "first" });
  outbox.enqueue("user", { topicId: "topic", body: "second" });
  assert.deepEqual(outbox.merge("user", "topic", []).map((message) => message.status), ["sending", "sending"]);
  assert.deepEqual(outbox.merge("another-user", "topic", []), []);
  await tick();
  assert.equal(releases.length, 1);
  releases[0]();
  await tick();
  assert.equal(releases.length, 2);
  const first = { id: "first", body: "first" };
  assert.deepEqual(outbox.merge("user", "topic", [first]).map((message) => message.body), ["first", "second"]);
  releases[1]();
  await tick();
  assert.equal(outbox.merge("user", "topic", [first, { id: "second", body: "second" }]).length, 2);
});
test("failed sends retain their text until explicitly removed", async () => {
  const outbox = createOptimisticOutbox(async () => { throw Error("offline"); });
  const item = outbox.enqueue("user", { topicId: "topic", body: "keep this" });
  await tick();
  assert.equal(outbox.merge("user", "topic", [])[0].status, "failed");
  assert.equal(outbox.merge("user", "topic", [])[0].body, "keep this");
  outbox.remove(item.id);
  assert.deepEqual(outbox.merge("user", "topic", []), []);
});

test("retry keeps the failed message visible and resends its reply target", async () => {
  const calls = [];
  const outbox = createOptimisticOutbox(async (input) => { calls.push(input); if (calls.length === 1) throw Error("offline"); return { id: "saved", ...input }; });
  const attachments = [{ type: "huddle", id: "linked" }];
  const item = outbox.enqueue("user", { topicId: "topic", body: "hello", replyToMessageId: "original", attachments });
  await tick();
  outbox.retry(item.id);
  assert.equal(outbox.merge("user", "topic", [])[0].status, "sending");
  await tick();
  assert.deepEqual(calls[1].attachments, attachments);
  assert.equal(calls[1].replyToMessageId, "original");
  assert.equal(calls[1].clientRequestId, calls[0].clientRequestId);
  assert.equal(outbox.merge("user", "topic", [])[0].status, "confirmed");
});

test("retry preserves the poll, its answer order and its request identifier", async () => {
  const calls = [];
  const outbox = createOptimisticOutbox(async input => {
    calls.push(input);
    if (calls.length === 1) throw Error("offline");
    return {...input,id:"saved"};
  });
  const poll = {multiple:true,answers:[{text:"Pizza",emoji:"🍕"},{text:"Tacos"}],votes:{}};
  const item = outbox.enqueue("user",{topicId:"topic",body:"Dinner?",poll});
  await tick();
  outbox.retry(item.id);
  await tick();
  assert.deepEqual(calls[1].poll,poll);
  assert.equal(calls[1].clientRequestId,calls[0].clientRequestId);
});

test("a server message reconciles a lost response by its request identifier", async () => {
  const outbox = createOptimisticOutbox(async () => { throw Error("response lost"); });
  const item = outbox.enqueue("user", { topicId: "topic", body: "hello" });
  await tick();
  const serverMessage = { id: "saved", clientRequestId: item.clientRequestId, body: "hello" };
  assert.deepEqual(outbox.merge("user", "topic", [serverMessage]), [serverMessage]);
  assert.deepEqual(outbox.merge("user", "topic", []), []);
});

test("simulated failure never calls the sender, including on retry", async () => {
  let calls = 0;
  const outbox = createOptimisticOutbox(async () => { calls++; });
  const item = outbox.enqueue("user", { topicId: "topic", body: "$#@", simulateFailure: true });
  assert.equal(item.status, "failed");
  outbox.retry(item.id);
  await tick();
  assert.equal(item.status, "failed");
  assert.equal(calls, 0);
});
