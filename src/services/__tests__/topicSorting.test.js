import { test } from "node:test";
import assert from "node:assert/strict";
import { compareTopics } from "../topicService.js";

test("huddles sort by pin and latest message, falling back to creation date", () => {
  const huddle = (id, isPinned, latestMessageAt, createdAt = "2026-01-01") => ({ id, isPinned, latestMessageAt, createdAt });
  const items = [huddle("old", false, "2026-02-01"), huddle("empty", false, null, "2026-02-15"), huddle("recent", false, "2026-03-01"), huddle("pinned", true, "2026-01-15"), huddle("pinned-empty", true, null, "2026-01-20")];
  assert.deepEqual(items.sort(compareTopics).map((item) => item.id), ["pinned-empty", "pinned", "recent", "empty", "old"]);
});
