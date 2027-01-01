import { test } from "node:test";
import assert from "node:assert/strict";
import { releasePage } from "../mediaSwipe.js";

test("a slow release snaps to the closest page in either direction", () => {
  assert.equal(releasePage(1,599,400,.1,4),1);
  assert.equal(releasePage(1,601,400,.1,4),2);
  assert.equal(releasePage(1,201,400,-.1,4),1);
  assert.equal(releasePage(1,199,400,-.1,4),0);
});

test("short flicks advance one tab while jitter and reversals stay put", () => {
  assert.equal(releasePage(1,450,400,.8,4),2);
  assert.equal(releasePage(1,350,400,-.8,4),0);
  assert.equal(releasePage(1,410,400,1,4),1);
  assert.equal(releasePage(1,650,400,-.8,4),1);
});

test("dragging beyond either edge stays within the visible tabs", () => {
  assert.equal(releasePage(0,-120,390,-1,4),0);
  assert.equal(releasePage(3,1340,390,1,4),3);
  assert.equal(releasePage(2,920,390,1,3),2);
});
