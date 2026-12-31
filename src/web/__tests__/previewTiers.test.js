import test from "node:test";
import assert from "node:assert/strict";
import { encodePreviewTiers } from "../previewTiers.js";

function mockCanvas(t) {
  const document = globalThis.document;
  t.after(() => { globalThis.document = document; });
  const createElement = () => ({
    getContext: () => ({drawImage(){}}),
    toDataURL() { return "data:image/webp;base64," + this.width + "x" + this.height; },
    toBlob(done, type, quality) {
      done({width:this.width,height:this.height,type,quality,size:this.width*this.height/5});
    },
  });
  globalThis.document = {createElement};
  return (width,height) => Object.assign(createElement(), {width,height});
}

test("poster encoding keeps aspect ratio, tries quality before resizing and stays within budgets", async t => {
  const canvas = mockCanvas(t);
  const {instant,thumb,detail} = await encodePreviewTiers(canvas(720,1080));
  assert.ok(instant.endsWith("53x80"));
  assert.deepEqual([thumb.width,thumb.height],[240,360]);
  assert.deepEqual([detail.width,detail.height],[720,1080]);
  const noisy = await encodePreviewTiers(canvas(1080,1080));
  assert.ok(noisy.thumb.size <= 20*1024 && noisy.detail.size <= 180*1024);
  assert.ok(noisy.thumb.quality < thumb.quality && noisy.detail.quality < detail.quality);
});

test("reuse small static originals and avoid duplicating a small video poster", async t => {
  const canvas = mockCanvas(t);
  const file = {size:12000,type:"image/png"};
  const small = await encodePreviewTiers(canvas(250,200),file);
  assert.ok(small.instant && !small.thumb && !small.detail);
  const medium = await encodePreviewTiers(canvas(600,320),file);
  assert.ok(medium.thumb && !medium.detail);
  const video = await encodePreviewTiers(canvas(240,160));
  assert.ok(video.thumb && !video.detail);
  assert.equal(video.thumb.width,240);
  const animation = await encodePreviewTiers(canvas(600,320),{...file,type:"image/gif"});
  assert.ok(animation.thumb && animation.detail);
});
