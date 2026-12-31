import dns from "node:dns/promises";
import https from "node:https";
import { Readable } from "node:stream";
import test from "node:test";
import assert from "node:assert/strict";
import { webLinks, previewStore } from "./webLinks.js";
import { createOptimisticOutbox } from "../../services/optimisticOutbox.js";
import { previewCache, metadata, pageUrl, publicAddress } from "../../../backend/push/linkPreview.cjs";

test("link extraction preserves surrounding punctuation, fragments and other links", () => {
  const value = "See (https://example.org/A_(B)#here), then www.example.net.";
  const [first,second] = [...webLinks(value)];
  assert.equal(first.href,"https://example.org/A_(B)#here");
  assert.equal(first.key,"https://example.org/A_(B)");
  assert.equal(value.slice(first.index, first.index+first.label.length),first.label);
  assert.equal(second.href,"https://www.example.net/");
  assert.deepEqual([...webLinks("https://user:pw@example.com javascript:alert(1)")],[]);
});

test("sending takes over a pending preview while replacing a draft cancels it", async () => {
  let calls = 0;
  const store = previewStore(async url => { calls++; return {title:url}; });
  const first = store.get("a",true);
  store.cancel("a");
  assert.ok(first.controller.signal.aborted);
  const next = store.get("b",true);
  assert.equal(store.get("b"),next);
  store.cancel("b");
  assert.ok(!next.controller.signal.aborted);
  await next.ready;
  assert.equal(store.peek("b").value.title,"b");
  assert.equal(calls,2);
});

test("retry keeps a link-only send link-only", async () => {
  let attempts = 0;
  const outbox = createOptimisticOutbox(async input => {
    assert.equal(input.linkPreview,false);
    if (!attempts++) throw Error("offline");
    return {id:"sent"};
  });
  const row = outbox.enqueue("me",{topicId:"chat",body:"https://example.org",linkPreview:false});
  await new Promise(resolve => setImmediate(resolve));
  const key = row.id;
  outbox.retry(key);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(row.status,"confirmed");
  assert.equal(attempts,2);
  outbox.remove(key);
});

test("preview cache shares in-flight fetches and remembers failures", async () => {
  let calls = 0;
  const lookup = previewCache(async () => { calls++; throw Error("no metadata"); });
  await Promise.all([lookup("https://example.org"),lookup("https://example.org/#test")]);
  assert.equal(await lookup("https://example.org"),null);
  assert.equal(calls,1);
});

test("metadata prefers Open Graph, decodes entities and falls back to plain titles", () => {
  assert.deepEqual(metadata('<title>Test</title><meta content="A &amp; B" property="og:title"><meta name="description" content="Details"><meta property="og:image" content="/cover.jpg">'),
    {title:"A & B",description:"Details",image:"/cover.jpg"});
  assert.equal(metadata("<title>Hello</title>").title,"Hello");
  assert.equal(metadata("<body>nothing</body>"),null);
});

test("preview requests restrict targets and resolved addresses", () => {
  for (const value of ["file:///tmp","http://127.0.0.1","http://[::1]","http://host.local","https://example.org:8080","http://user@example.org"])
    assert.throws(() => pageUrl(value));
  for (const ip of ["0.0.0.0","127.0.0.1","10.1.2.3","169.254.169.254","192.168.1.1","172.20.1.1","::1"])
    assert.equal(publicAddress(ip),false);
  assert.equal(publicAddress("1.1.1.1"),true);
});

test("fetch pins public addresses and resolves relative thumbnails after redirects", async t => {
  t.mock.method(dns,"resolve4",async host => host === "local.example" ? ["127.0.0.1"] : ["1.1.1.1"]);
  const requests = [];
  t.mock.method(https,"get",(url,options,respond) => {
    options.lookup(url.hostname,{},(_,ip) => assert.equal(ip,"1.1.1.1"));
    requests.push(url.href);
    const redirect = url.pathname === "/" || url.pathname === "/blocked";
    const image = url.pathname.endsWith(".jpg");
    const res = Readable.from([Buffer.from(image ? "img" : '<title>Demo</title><meta property="og:image" content="cover.jpg">')]);
    res.statusCode = redirect ? 302 : 200;
    res.headers = redirect ? {location:url.pathname === "/" ? "/pages/demo" : "https://local.example/"} :
      {"content-type":image ? "image/jpeg" : "text/html"};
    respond(res);
    return res;
  });
  const lookup = previewCache();
  const result = await lookup("https://example.org/","me");
  assert.equal(result.title,"Demo");
  assert.equal(result.image,"data:image/jpeg;base64,aW1n");
  assert.equal(await lookup("https://example.org/blocked","me"),null);
  assert.deepEqual(requests,["https://example.org/","https://example.org/pages/demo",
    "https://example.org/pages/cover.jpg","https://example.org/blocked"]);
});
