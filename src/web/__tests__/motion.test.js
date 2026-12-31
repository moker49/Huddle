import test from "node:test";
import assert from "node:assert/strict";
import { fadeIn, revealMedia } from "../motion.js";

function setup(t) {
  let duration = ".3s", reduced = false;
  const globals = {
    CSS: { supports: () => true },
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
  return {
    duration(value) { duration = value; },
    reduce() { reduced = true; },
  };
}

test("media fades respect source and minified CSS durations and reduced motion", t => {
  const settings = setup(t);
  const element = { animate: (_, options) => options.duration };
  for (const duration of ["300ms", " .3s "]) {
    settings.duration(duration);
    assert.equal(fadeIn(element, "--media-fade-duration"), 300);
  }
  assert.equal(fadeIn(element), 130);
  settings.reduce();
  assert.equal(fadeIn(element), undefined);
});

function stack() {
  const children = [];
  const container = {
    get firstElementChild() { return children[0]; },
    get lastElementChild() { return children.at(-1); },
    append(image) { children.push(image); },
  };
  function show(src,item = {type:"remix"}) {
    const image = {
      src, naturalWidth:80, style:{},
      remove() { children.splice(children.indexOf(image),1); },
      animate(frames,options) {
        return image.animation = {frames,options,effect:{getTiming:() => options}};
      },
    };
    revealMedia(item,container,image);
    return image;
  }
  return {children,show};
}

test("a rapid detail upgrade keeps the same complementary fades and only two layers", t => {
  setup(t);
  const {children,show} = stack();
  const instant = show("instant");
  const warm = show("warm");
  const incoming = warm.animation;
  assert.equal(warm.style.mixBlendMode,"plus-lighter");
  assert.deepEqual(instant.animation.frames,[...incoming.frames].reverse());
  for (const key of ["duration","easing"]) assert.equal(instant.animation.options[key],incoming.options[key]);
  show("detail");
  assert.deepEqual(children.map(i => i.src),["instant","detail"]);
  assert.equal(warm.animation,incoming);
  incoming.onfinish();
  assert.deepEqual(children,[warm]);
  assert.equal(warm.style.mixBlendMode,"");
});

test("reduced motion swaps transparent images immediately", t => {
  const settings = setup(t);
  const {children,show} = stack();
  show("instant");
  settings.reduce();
  assert.deepEqual(children,[show("warm")]);
});

test("older browsers keep opaque fades but swap transparent images", t => {
  setup(t);
  CSS.supports = () => false;
  const {children,show} = stack();
  show("instant");
  const warm = show("warm");
  assert.deepEqual(children,[warm]);
  const high = show("detail",{type:"photo",original:"photo.jpg"});
  assert.equal(children.length,2);
  assert.equal(warm.animation,undefined);
  high.animation.onfinish();
  assert.deepEqual(children,[high]);
});
