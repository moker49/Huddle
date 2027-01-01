import test from "node:test";
import assert from "node:assert/strict";

test("Android streams PNGs one write at a time and keeps remote downloads out of the byte stream", async t => {
  const messages = [];
  let receive, busy = false, rejectNext = false;
  const port = {
    postMessage(data) {
      if (!data.startsWith("{")) return;
      const message = JSON.parse(data);
      messages.push(message);
      const chunk = message.operation === "chunk";
      if (chunk) {
        assert.equal(busy,false);
        busy = true;
      }
      setImmediate(() => {
        const ok = !(chunk && rejectNext);
        if (chunk) { busy = false; rejectNext = false; }
        const type = message.action === "download" ? "download" : "push";
        port.onmessage({data:JSON.stringify({type,id:message.id,ok})});
      });
    },
  };
  const window = {addEventListener(name,fn) { if (name === "message") receive = fn; }};
  window.top = window;
  const mocks = {
    window, location:{href:"https://chat.example/topics/room"},
    navigator:{userAgent:"HuddleAndroid/1 HuddleDownloads/1"},
    document:{activeElement:null,addEventListener() {}},
    FileReader: class {
      async readAsDataURL(blob) {
        this.result = "data:;base64,"+Buffer.from(await blob.arrayBuffer()).toString("base64");
        this.onload();
      }
    },
  };
  for (const [key,value] of Object.entries(mocks)) {
    const original = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(() => original ? Object.defineProperty(globalThis,key,original) : delete globalThis[key]);
  }
  const bridge = await import("../native.js");
  bridge.initNative();
  receive({data:"huddle-native-v1",ports:[port]});
  assert.equal(bridge.nativeDownloads,true);
  await bridge.downloadUrl("/api/files/media/1/photo.jpg?token=mock","Photo.jpg");
  assert.equal(messages[0].url,"https://chat.example/api/files/media/1/photo.jpg?token=mock");
  assert.equal(messages[0].name,"Photo.jpg");
  const bytes = Buffer.alloc(400001,219);
  await bridge.downloadCanvas(new Blob([bytes]));
  const chunks = messages.filter(m=>m.operation==="chunk");
  assert.equal(chunks.length,3);
  assert.deepEqual(Buffer.concat(chunks.map(m=>Buffer.from(m.data,"base64"))),bytes);
  rejectNext = true;
  await assert.rejects(bridge.downloadCanvas(new Blob(["incomplete"])),/Downloads/);
  await bridge.downloadCanvas(new Blob(["retry"]));
  assert.deepEqual(messages.slice(-3).map(m=>m.operation),["cancel","start","chunk"]);
  assert.equal((await bridge.pushCommand("state","test")).type,"push");
});
