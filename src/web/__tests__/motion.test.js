import test from "node:test";
import assert from "node:assert/strict";
import { fadeIn } from "../motion.js";

test("media fades use the same milliseconds with source and minified CSS and respect reduced motion", t => {
  let duration, reduced = false;
  const globals = {
    document: { documentElement: {} },
    getComputedStyle: () => ({ getPropertyValue: variable => variable === "--media-fade-duration" ? duration : ".13s" }),
    matchMedia: () => ({ matches: reduced }),
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  const element = { animate: (_, options) => options.duration };
  for (duration of ["300ms", " .3s "]) assert.equal(fadeIn(element, "--media-fade-duration"), 300);
  assert.equal(fadeIn(element), 130);
  reduced = true;
  assert.equal(fadeIn(element, "--media-fade-duration"), undefined);
});
