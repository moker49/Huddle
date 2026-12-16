import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalJsonStorage } from "../localJsonStorage.js";
import { LocalMessageService } from "../messageService.js";

function memoryStorage() {
  const values = new Map();
  return {
    get length() { return values.size; },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

test("clearing Huddle data leaves other browser storage intact", async () => {
  const storage = new LocalJsonStorage(memoryStorage());
  await storage.write("auth", "session");
  await storage.write("huddle:a", 1);
  await storage.write("huddle:b", 2);
  await storage.clearNamespace("huddle:");
  assert.equal(await storage.read("auth"), "session");
  assert.equal(await storage.read("huddle:a"), null);
  assert.equal(await storage.read("huddle:b"), null);
});

test("invalid JSON does not prevent recovery on the next write", async () => {
  const backend = memoryStorage();
  backend.setItem("huddle:data", "{");
  const storage = new LocalJsonStorage(backend);
  assert.equal(await storage.read("huddle:data"), null);
  await storage.write("huddle:data", { id: 1 });
  assert.deepEqual(await storage.read("huddle:data"), { id: 1 });
});

test("drafts survive a browser reload and remain private to the active account", async () => {
  const backend = memoryStorage();
  const first = new LocalMessageService(new LocalJsonStorage(backend));
  first.setAccountScope("alex");
  await first.saveDraft("topic", "Saturday");
  const next = new LocalMessageService(new LocalJsonStorage(backend));
  next.setAccountScope("cam");
  assert.equal(await next.getDraft("topic"), "");
  next.setAccountScope("alex");
  assert.equal(await next.getDraft("topic"), "Saturday");
});
