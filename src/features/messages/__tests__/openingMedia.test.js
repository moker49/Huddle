import test from "node:test";
import assert from "node:assert/strict";
import { openingMedia } from "../openingMedia.js";

function media(id, props = {}) {
  return { id, attachments: [{ id, type: "photo", original: "photo.jpg", preview: "preview.jpg", width: 400, height: 800 }], ...props };
}
const candidates = messages => openingMedia(messages, 800, 400).map(item => item.id);

test("warm saved web snapshots with visible media, excluding pending and deleted cards", () => {
  const card = {id:"message",topicId:"topic",linkPreview:"snapshot"};
  assert.deepEqual(openingMedia([card,{...card,previewPending:true},{...card,isDeleted:true}],800,400),
    [{type:"web-preview",...card}]);
});

test("caught-up chats prioritize the newest visible media", () => {
  assert.deepEqual(candidates([media("old"), media("middle"), media("new")]), ["new", "middle"]);
});

test("an unread gallery opens near the divider, even when newer messages exist", () => {
  assert.deepEqual(candidates([
    media("before"), media("root"), media("part", { galleryRoot: "root", isUnread: true }),
    media("after"), media("latest"),
  ]), ["root", "part", "after", "before"]);
});

test("include GIF posters and flattened remixes but skip deleted messages and links", () => {
  assert.deepEqual(candidates([
    media("deleted", { isDeleted: true }), media("remix", { canvasPreview: {id:"flat",width:500,height:320}, canvas: [{ id: "photo" }, { file: media("layer").attachments[0] }] }),
    { id: "links", attachments: [{ type: "huddle" }, { type: "giphy", id: "gif" }] },
  ]), ["gif", "flat"]);
  assert.deepEqual(candidates([media("legacy", {canvas:[{id:"photo"}]})]), []);
});

test("the first unread message at the top leaves the whole screen for newer rows", () => {
  assert.deepEqual(candidates([media("first", { isUnread: true }), media("second"), media("third")]),
    ["first", "second"]);
});

test("a many-screen gallery prioritizes the opening end", () => {
  const attachments = Array.from({ length: 50 }, (_, id) => ({ type: "photo", id }));
  const ids = candidates([{ attachments }]);
  assert.equal(ids[0], 49);
  assert.ok(ids.length < attachments.length);
});
