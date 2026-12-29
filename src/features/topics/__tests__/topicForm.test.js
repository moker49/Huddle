import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createMemberLookup,
  getConnectionIdsForTopicMemberIds,
  getTopicMemberIdsWithoutConnections,
} from "../topicForm.js";
test("topic settings resolves pending phone members to selectable connection IDs", () => {
  const connections = [
    {
      id: "phone:#27",
      displayName: "",
      tag: "",
      phoneNumber: "#27",
      createdAt: "2026-07-20T00:00:00.000Z",
    },
  ];
  assert.deepEqual(getConnectionIdsForTopicMemberIds(["#27"], connections), ["phone:#27"]);
});
test("topic settings retains huddle members that are not editable network connections", () => {
  const connections = [
    {
      id: "account-a",
      displayName: "Account A",
      tag: "@accounta",
      phoneNumber: "#1",
      createdAt: "2026-07-20T00:00:00.000Z",
    },
  ];
  assert.deepEqual(getTopicMemberIdsWithoutConnections(["account-a", "account-b"], connections), [
    "account-b",
  ]);
});

test("member lookup preserves contact order and resolves overlapping aliases once", () => {
  const people = [
    { id: "a", tag: "@Alex", phoneNumber: "#1" },
    { id: "b", tag: "@Bob", phoneNumber: "#2" },
  ];
  const lookup = createMemberLookup(people);
  assert.deepEqual(lookup(["b", "phone:#1", "tag:@alex", "unknown"]), people);
  assert.deepEqual(lookup([" @BOB "]), [people[1]]);
  assert.deepEqual(lookup([]), []);
});
