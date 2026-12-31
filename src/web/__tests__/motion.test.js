import test from "node:test";
import assert from "node:assert/strict";
import { fadeIn, revealMedia } from "../motion.js";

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
  let removed = false;
  const previous = [{remove() { removed = true; }}];
  const animation = {};
  const image = {animate: () => animation};
  revealMedia({type:"photo",original:"photo.jpg"},image,previous);
  assert.equal(removed,false);
  animation.onfinish();
  assert.equal(removed,true);
  reduced = true;
  assert.equal(fadeIn(element, "--media-fade-duration"), undefined);
});

test("translucent media replaces prior tiers before the next paint", () => {
  for (const item of [
    {type:"remix"},
    {type:"photo",original:"drawing.png"},
    {type:"photo",original:"sticker.webp"},
    {type:"giphy"},
  ]) {
    const images = new Set();
    for (const tier of ["instant","warm","detail","original"]) {
      const previous = [...images];
      const image = {tier,remove() { images.delete(image); }};
      images.add(image);
      revealMedia(item,image,previous);
      assert.deepEqual([...images],[image]);
    }
  }
});
