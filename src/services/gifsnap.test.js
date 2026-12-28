import test from "node:test";
import assert from "node:assert/strict";
import { gifFile, gifPage } from "./gifsnap.js";

const url = "https://media.gifsnap.com/gifs/example.webp";

test("GIF search encodes queries and only accepts GifSnap media", async t => {
  t.mock.method(globalThis, "fetch", async (request, options) => {
    assert.equal(request.pathname, "/api/v1/gifs/search");
    assert.equal(request.searchParams.get("q"), "a & b");
    assert.equal(request.searchParams.get("page"), "2");
    assert.equal(options.credentials, "omit");
    assert.equal(options.referrerPolicy, "no-referrer");
    return Response.json({
      data: [{ id: "a", url, preview_url: "https://example.com/bad" }, { id: "b", url: "https://media.gifsnap.com.example.com/" }],
      pagination: { has_next: true, next_page: 3 },
    });
  });
  const page = await gifPage("a & b", 2);
  assert.equal(page.next, 3);
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].poster, url);
});

test("picker preserves GIF and WebP bytes with the correct extension", async t => {
  for (const [data, extension] of [["GIF89a123456", "gif"], ["RIFF1234WEBP", "webp"]]) {
    const mock = t.mock.method(globalThis, "fetch", async () => new Response(data));
    const file = await gifFile({ url });
    assert.equal(file.name, "reaction." + extension);
    assert.equal(await file.text(), data);
    mock.mock.restore();
  }
});

test("oversized and unsupported GIF results are rejected before upload", async t => {
  const responses = [new Response("GIF89a", { headers: { "content-length": "10485761" } }), new Response("<html>")];
  t.mock.method(globalThis, "fetch", async () => responses.shift());
  await assert.rejects(gifFile({ url }), /10 MB/);
  await assert.rejects(gifFile({ url }), /Unsupported/);
});
