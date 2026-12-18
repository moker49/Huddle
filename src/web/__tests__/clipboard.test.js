import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { copyText } from "../clipboard.js";

const originalNavigator = globalThis.navigator;
const originalDocument = globalThis.document;
afterEach(() => {
  Object.defineProperty(globalThis, "navigator", { value: originalNavigator, configurable: true });
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
});

test("copies with the clipboard API when available", async () => {
  let copied;
  Object.defineProperty(globalThis, "navigator", {
    value: { clipboard: { writeText: async text => { copied = text; } } },
    configurable: true,
  });
  assert.equal(await copyText("hello"), true);
  assert.equal(copied, "hello");
});

test("falls back to selecting text and reports a failed copy", async () => {
  let field;
  Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
  globalThis.document = {
    activeElement: null,
    createElement: () => field = {
      style: {}, focus() {}, select() { this.selected = true; },
      setSelectionRange(start, end) { this.range = [start, end]; },
      remove() { this.removed = true; },
    },
    body: { append() {} },
    execCommand: () => false,
  };
  assert.equal(await copyText("hello"), false);
  assert.equal(field.value, "hello");
  assert.equal(field.selected, true);
  assert.deepEqual(field.range, [0, 5]);
  assert.equal(field.removed, true);
});
