import test from "node:test";
import assert from "node:assert/strict";
import { mediaLimitError } from "./mediaLimits.js";

test("30 media across picker visits, excluding huddle links", () => {
  const selected = new Map([["link", {type: "huddle"}], ["photo", {type: "photo", size: 1}]]);
  const files = Array(30).fill({size: 1});
  assert.match(mediaLimitError(selected, files), /30/);
  selected.delete("photo");
  assert.equal(mediaLimitError(selected, files), undefined);
});

test("250 MB combined is inclusive, including queued attachments", () => {
  const selected = new Map([["video", {type: "video", size: 240 * 1048576}]]);
  const photo = {size: 10 * 1048576};
  assert.equal(mediaLimitError(selected, [photo]), undefined);
  assert.match(mediaLimitError(selected, [photo, {size: 1}]), /250 MB/);
});

test("a single file over 250 MB is rejected before the upload queue", () => {
  const size = 250 * 1048576;
  assert.equal(mediaLimitError(new Map(), [{ size }]), undefined);
  assert.match(mediaLimitError(new Map(), [{ size: size + 1 }]), /file.*250\s*MB/i);
});
