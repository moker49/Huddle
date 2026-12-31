import { test } from "node:test";
import assert from "node:assert/strict";
import { pollShortcutTarget } from "./pollShortcut.js";

const summaries = ["new","middle","old"].map(id => ({id,question:id,voted:false}));
const message = (id,voted) => ({id,body:id,poll:{votes:voted ? {me:{choices:[0]}} : {}}});
const target = (...messages) => pollShortcutTarget(summaries,new Map(messages.map(m => [m.id,m])),"me");

test("oldest unanswered poll wins even outside the loaded page", () => {
  assert.equal(target(message("new",false)).id,"old");
  assert.equal(target(message("old",true),message("middle",false),message("new",false)).id,"middle");
  assert.equal(target(message("old",false),message("middle",true),message("new",true)).id,"old");
});

test("after voting, use the newest active poll and ignore closed or deleted polls", () => {
  const old = message("old",true);
  const middle = message("middle",true);
  const recent = message("new",true);
  assert.deepEqual(target(old,middle,recent),{id:"new",question:"new",voted:true});
  recent.poll.ended = true;
  assert.equal(target(old,middle,recent).id,"middle");
  middle.isDeleted = true;
  old.poll.ended = true;
  assert.equal(target(old,middle,recent),undefined);
});

test("new messages can arrive before the topic summaries", () => {
  const newest = message("latest",false);
  const voted = summaries.map(p => ({...p,voted:true}));
  assert.equal(pollShortcutTarget(voted,new Map(),"me").id,"new");
  assert.equal(pollShortcutTarget(voted,new Map([[newest.id,newest]]),"me").id,"latest");
});
