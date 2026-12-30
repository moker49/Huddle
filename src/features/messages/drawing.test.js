import test from "node:test";
import assert from "node:assert/strict";
import { drawingTransform, strokeHistory } from "./drawing.js";

const red = { color: "#ff6262", width: 5, points: [0,0,1,2] };
const blue = { color: "#6699ff", width: 14, points: [3,4,5,6] };

test("bulk edits independently restore mixed colors and widths without changing saved strokes", () => {
  const original = [red,blue];
  const history = strokeHistory(original);
  assert.equal(history.common("color"), undefined);
  history.edit("width",9);
  assert.deepEqual(history.strokes.map(s => s.color),[red.color,blue.color]);
  history.edit("color",red.color);
  assert.equal(history.common("width"),9);
  assert.equal(history.common("color"),red.color);
  history.undo();
  assert.deepEqual(history.strokes.map(s => s.color),[red.color,blue.color]);
  history.undo();
  assert.equal(history.canUndo,false);
  assert.deepEqual(history.strokes,original);
  history.redo();
  history.redo();
  assert.equal(history.common("color"),red.color);
  assert.equal(history.common("width"),9);
  assert.deepEqual(original.map(s => s.width),[5,14]);
});

test("drawing and restyling share undo without changing future strokes", () => {
  const history = strokeHistory();
  history.add(red);
  history.edit("width",5);
  history.edit("width",22);
  history.add(blue);
  assert.equal(history.strokes[1].width,14);
  history.undo();
  history.undo();
  assert.deepEqual(history.strokes,[red]);
  history.redo();
  assert.equal(history.common("width"),22);
  history.add(red);
  assert.equal(history.canRedo,false);
  history.undo();
  history.undo();
  history.undo();
  assert.deepEqual(history.strokes,[]);
});

test("discard is unnecessary after restoring the saved style or undoing new strokes", () => {
  const history = strokeHistory([red]);
  history.edit("width", 14);
  assert.equal(history.changed, true);
  history.edit("width", red.width);
  assert.equal(history.changed, false);
  history.add(blue);
  assert.equal(history.changed, true);
  history.undo();
  assert.equal(history.changed, false);
});

test("reopening a rotated, scaled or reflected drawing preserves stroke coordinates", () => {
  for (const flipX of [true,false]) for (const flipY of [true,false]) {
    const transform = drawingTransform({x:32,y:-14,angle:1.34,scale:2.5,flipX,flipY},0.75);
    const {x,y} = transform.position(13,-27);
    const [u,v] = transform.local(x,y);
    assert.ok(Math.abs(u-13) < 1e-9 && Math.abs(v+27) < 1e-9);
  }
});
