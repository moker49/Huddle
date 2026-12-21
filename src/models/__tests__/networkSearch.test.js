import test from "node:test";
import assert from "node:assert/strict";
import { networkMatchesSearch } from "../connectionDisplay.js";

test("network search matches names and phone numbers anywhere, ignoring case", () => {
  const member = { displayName: "Alex Rivera", phoneNumber: "#15551234", tag: "" };
  assert.equal(networkMatchesSearch(member, "  RIVERA "), true);
  assert.equal(networkMatchesSearch(member, "555"), true);
  assert.equal(networkMatchesSearch(member, "#1555"), true);
  assert.equal(networkMatchesSearch(member, "other"), false);
  assert.equal(networkMatchesSearch(member, ""), true);
});

test("network search finds members who have only a phone number", () => {
  const member = { displayName: "", phoneNumber: "phone:#12345", tag: "" };
  assert.equal(networkMatchesSearch(member, "234"), true);
});
