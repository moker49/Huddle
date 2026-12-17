import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import PocketBase from "pocketbase";
import { startBackend } from "./server.js";
const dir = await mkdtemp(join(tmpdir(), "huddle-test-"));
const server = await startBackend(18091, dir);
const url = "http://127.0.0.1:18091";
const adminEmail = "admin@example.com",
  adminPassword = "test-password-987654";
try {
  execFileSync(resolve("backend/pocketbase.exe"), [
    "superuser",
    "create",
    adminEmail,
    adminPassword,
    "--dir=" + dir,
    "--hooksDir=" + resolve("backend/pb_hooks"),
    "--migrationsDir=" + resolve("backend/pb_migrations"),
  ]);
  const admin = new PocketBase(url);
  await admin.collection("_superusers").authWithPassword(adminEmail, adminPassword);
  const setting = (await admin.collection("registration_settings").getFullList())[0];
  await admin
    .collection("registration_settings")
    .update(setting.id, { secret: "test-secret", enabled: true });
  const anon = new PocketBase(url);
  const create = (pb, phone, name, token = "test-secret") =>
    pb.send("/api/register", {
      method: "POST",
      body: {
        phone,
        displayName: name,
        password: "password123",
        passwordConfirm: "password123",
        token,
      },
    });
  await assert.rejects(create(anon, "#1", "Wrong", "bad"), { status: 403 });
  await assert.rejects(
    anon
      .collection("users")
      .create({ phone: "#1", password: "password123", passwordConfirm: "password123" }),
    { status: 403 },
  );
  await create(anon, "#1", "Alex");
  const a = new PocketBase(url);
  await a.collection("users").authWithPassword("#1", "password123");
  const call = (pb, action, data = {}) =>
    pb.send("/api/huddle/" + action, { method: "POST", body: data });
  const ghost = await call(a, "add-contact", { identifier: "#2" });
  const topic = await call(a, "create-topic", { title: "Plans", memberIds: [ghost.id] });
  await call(a, "send", { topicId: topic.id, body: "Hello" });
  await create(anon, "#2", "Cam");
  const b = new PocketBase(url);
  await b.collection("users").authWithPassword("#2", "password123");
  const profile = await call(b, "profile");
  assert.equal(profile.id, ghost.id);
  assert.equal((await call(b, "topics"))[0].id, topic.id);
  assert.ok((await call(b, "messages", { topicId: topic.id })).some((m) => m.body === "Hello"));
  const memberships = await b.collection("memberships").getFullList();
  assert.equal(memberships[0].person, ghost.id);
  await assert.rejects(create(anon, "#2", "Duplicate"), { status: 400 });
  await assert.rejects(call(b, "add-contact", { identifier: "@alex" }), { status: 400 });
  await call(b, "save-profile", { displayName: "Cam updated", phoneNumber: "#99" });
  assert.equal((await call(b, "profile")).phoneNumber, "#2");
  await admin.collection("registration_settings").update(setting.id, { secret: "new-secret" });
  await assert.rejects(create(anon, "#3", "Lee"), { status: 403 });
  await create(anon, "#3", "Lee", "new-secret");
  await admin.collection("registration_settings").update(setting.id, { enabled: false });
  await assert.rejects(create(anon, "#4", "Disabled", "new-secret"), { status: 403 });
  console.log("PocketBase registration, ghost upgrade, access and rotation checks passed.");
} catch (error) {
  console.error(error.status, JSON.stringify(error.response) ?? error.message, error.stack);
  process.exitCode = 1;
} finally {
  const done = once(server, "exit");
  server.kill();
  await done;
  await rm(dir, { recursive: true, force: true });
}
