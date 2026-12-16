import { test } from "node:test";
import assert from "node:assert/strict";
import { getConnectionDisplayName } from "../connectionDisplay.js";
import { formatPublicIdentifier } from "../identifierDisplay.js";
test("public identifier display strips internal phone and tag prefixes", () => {
  assert.equal(formatPublicIdentifier("phone:#27"), "#27");
  assert.equal(formatPublicIdentifier("tag:@mytag"), "@mytag");
});
test("connection display fallback strips internal identifier prefixes", () => {
  assert.equal(
    getConnectionDisplayName({ displayName: "", tag: "tag:@mytag", phoneNumber: "" }),
    "@mytag",
  );
  assert.equal(
    getConnectionDisplayName({ displayName: "", tag: "", phoneNumber: "phone:#27" }),
    "#27",
  );
});
