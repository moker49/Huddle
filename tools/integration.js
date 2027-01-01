import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import PocketBase from "pocketbase";
import { startBackend } from "./server.js";
const dir = await mkdtemp(join(tmpdir(), "huddle-test-"));
const server = await startBackend(18091, dir);
const queuedPushes = [];
let db, previewFetches = 0;
const push = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => { body += chunk; });
  req.on("end", () => {
    if (req.url === "/preview") {
      res.setHeader("Content-Type","application/json");
      return res.end(JSON.stringify({ preview:{ title:JSON.parse(body).url,description:"version "+ ++previewFetches } }));
    }
    if (req.url === "/send") queuedPushes.push(JSON.parse(body));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(req.url === "/key" ? { publicKey: "test-key", android: true } : { ok: true }));
  });
});
await new Promise((resolve, reject) => { push.once("error", reject); push.listen(8092, "127.0.0.1", resolve); });
const url = "http://127.0.0.1:18091";
const adminEmail = "admin@example.com",
  adminPassword = "test-password-987654";
try {
  execFileSync(resolve("backend/pocketbase.exe"), [
    "superuser",
    "create",
    adminEmail,
    adminPassword,
    "--dir=" + dir,
    "--hooksDir=" + resolve("backend/pb_hooks"),
    "--migrationsDir=" + resolve("backend/pb_migrations"),
  ]);
  const admin = new PocketBase(url);
  await admin.collection("_superusers").authWithPassword(adminEmail, adminPassword);
  const startedAt = Date.now();
  const setting = (await admin.collection("registration_settings").getFullList())[0];
  await admin
    .collection("registration_settings")
    .update(setting.id, { secret: "test-secret", enabled: true });
  const anon = new PocketBase(url);
  const create = (pb, phone, name, token = "test-secret") =>
    pb.send("/api/register", {
      method: "POST",
      body: {
        phone,
        displayName: name,
        password: "password123",
        passwordConfirm: "password123",
        token,
      },
    });
  await assert.rejects(create(anon, "#1", "Wrong", "bad"), { status: 400 });
  await assert.rejects(
    anon
      .collection("users")
      .create({ phone: "#1", password: "password123", passwordConfirm: "password123" }),
    { status: 403 },
  );
  await create(anon, "#1", "Alex");
  const a = new PocketBase(url);
  a.autoCancellation(false);
  await a.collection("users").authWithPassword("#1", "password123");
  const call = (pb, action, data = {}) =>
    pb.send("/api/huddle/" + action, { method: "POST", body: data });
  const ghost = await call(a, "add-contact", { identifier: "#2" });
  const otherGhost = await call(a, "add-contact", { identifier: "#50" });
  const topic = await call(a, "create-topic", { title: "Plans", memberIds: [ghost.id, otherGhost.id] });
  await call(a, "send", { topicId: topic.id, body: "Hello" });
  await create(anon, "#2", "Cam");
  const b = new PocketBase(url);
  await b.collection("users").authWithPassword("#2", "password123");
  await create(anon, "#50", "Lee");
  const c = new PocketBase(url);
  // The default PocketBase auth burst limit allows two sign-ins per three seconds.
  await new Promise((resolve) => setTimeout(resolve, 3100));
  await c.collection("users").authWithPassword("#50", "password123");
  const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/test", keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) } };
  assert.equal((await b.send("/api/push/key")).publicKey, "test-key");
  await b.send("/api/push/subscribe", { method: "POST", body: subscription });
  await assert.rejects(a.send("/api/push/subscribe", { method: "POST", body: subscription }), { status: 403 });
  assert.deepEqual(await call(b, "notification-preferences"), { active: true, archived: false });
  const sender = (await call(a,"profile")).id;
  // Subscribe through PocketBase's actual SSE transport to verify recipient identity.
  const presence = new AbortController();
  try {
    const stream = await fetch(url+"/api/realtime",{signal:presence.signal});
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
    let events = "";
    async function untilEvent(pattern) {
      while (!pattern.test(events)) events += (await reader.read()).value;
    }
    const timeout = setTimeout(() => presence.abort(),4000);
    await untilEvent(/"clientId":"[^"]+"/);
    const clientId = JSON.parse(events.match(/data:\s*(\{.*\})/)[1]).clientId;
    const typing = "typing-"+topic.id;
    await b.send("/api/realtime",{method:"POST",body:{clientId,subscriptions:[typing]}});
    for (const value of [true,false]) {
      await a.send("/api/huddle/typing",{method:"POST",body:{topicId:topic.id,typing:value}});
      await untilEvent(new RegExp('"typing":'+value));
      assert.ok(events.includes(sender));
    }
    clearTimeout(timeout);
  } finally { presence.abort(); }
  const nextPreview = () => sender + ":" + crypto.randomUUID();
  const previewOptions = { method:"POST", body:{url:"https://example.org/page",key:nextPreview()} };
  await assert.rejects(anon.send("/api/link-preview", previewOptions), { status:401 });
  assert.equal((await a.send("/api/link-preview", previewOptions)).preview.title, previewOptions.body.url);
  const originalRequest = { topicId: topic.id, body: "Default active notifications https://example.org/page", linkPreview:previewOptions.body.key, clientRequestId: "test-retry-identifier" };
  const original = await call(a, "send", originalRequest);
  const repeated = await call(a, "send", originalRequest);
  assert.equal(repeated.id, original.id);
  assert.equal(repeated.already_sent, true);
  assert.equal(queuedPushes.length, 1);
  assert.equal((await call(a, "messages", { topicId: topic.id })).filter((entry) => entry.client_request_id === originalRequest.clientRequestId).length, 1);
  assert.equal((await call(b, "messages", { topicId: topic.id })).find((entry) => entry.id === original.id).client_request_id, null);
  assert.equal((await call(b, "messages", { topicId: topic.id })).find(entry => entry.id === original.id).linkPreview,previewOptions.body.key);
  const snapshot = (client,message) => call(client,"link-snapshot",{topicId:topic.id,messageId:message.id,key:message.linkPreview});
  assert.equal((await snapshot(b,original)).preview.description,"version 1");
  const secondKey = nextPreview();
  const pending = await call(a,"send",{...originalRequest,clientRequestId:"early-send",linkPreview:secondKey});
  assert.equal(pending.previewPending,true);
  assert.deepEqual(await snapshot(b,pending),{});
  await a.send("/api/link-preview",{method:"POST",body:{...previewOptions.body,key:secondKey}});
  assert.equal((await snapshot(b,pending)).preview.description,"version 2");
  assert.equal((await snapshot(b,original)).preview.description,"version 1");
  assert.equal(previewFetches,2);
  await assert.rejects(b.send("/api/link-preview",previewOptions),{status:400});
  assert.deepEqual(await snapshot(b,{...original,linkPreview:secondKey}),{});
  const caption = await call(a,"edit",{topicId:topic.id,messageId:pending.id,body:"Updated caption https://example.org/page"});
  assert.equal((await snapshot(b,caption)).preview.description,"version 2");
  await call(a,"delete-message",{topicId:topic.id,messageId:pending.id});
  assert.deepEqual(await snapshot(b,pending),{});
  const concurrentRequest = { topicId: topic.id, body: "Concurrent retry", clientRequestId: "concurrent-retry-identifier" };
  const [firstAttempt, secondAttempt] = await Promise.all([call(a, "send", concurrentRequest), call(a, "send", concurrentRequest)]);
  assert.equal(firstAttempt.id, secondAttempt.id);
  assert.equal(firstAttempt.linkPreview,false);
  assert.equal(queuedPushes.length, 3);
  queuedPushes.length = 0;
  const sent = await call(a, "send", { topicId: topic.id, body: "Private text" });
  const unreadBeforeReactions = (await call(b, "topic", { topicId: topic.id })).topic.unreadCount;
  const targetCanvas = {topicId:topic.id, messageId:sent.id};
  assert.equal(sent.editing,null);
  const openCanvas = async client => {
    const {token,revision} = await call(client,"canvas-open",targetCanvas);
    return {...targetCanvas,token,revision};
  };
  const openedAt = Date.now();
  const editB = await openCanvas(b);
  const editing = (await call(a,"messages",{topicId:topic.id})).find(m=>m.id===sent.id).editing;
  assert.equal(editing.name,"Cam");
  assert.ok(editing.until >= openedAt + 15000 && editing.until <= Date.now() + 15000);
  await assert.rejects(call(a,"edit",{...targetCanvas,body:"Changed"}),{status:400});
  await assert.rejects(openCanvas(a), {status:400});
  await assert.rejects(openCanvas(b), {status:400});
  const renewedAt = Date.now();
  const renewed = await call(b,"canvas-renew",editB);
  assert.ok(renewed.until >= renewedAt + 15000 && renewed.until <= Date.now() + 15000);
  const base = {id:"body",x:0,y:0,scale:1,angle:0};
  const added = {...base,id:"test-layer",text:"hello",color:"#82d5c7",owner:sent.author_id,scale:20};
  const commit = (client,edit,...layers) => call(client,"canvas-save",{...edit,layers});
  await assert.rejects(commit(b,editB,{...base,x:10},added),{status:400});
  await assert.rejects(commit(b,editB,base,{...added,scale:20.01}),{status:400});
  await assert.rejects(commit(b,editB,{...base,flipX:true},added),{status:400});
  await assert.rejects(commit(b,editB,base,{...added,flipY:1}),{status:400});
  await assert.rejects(commit(b,editB,{...base,opacity:90},added),{status:400});
  await assert.rejects(commit(b,editB,base,{...added,opacity:95}),{status:400});
  await assert.rejects(commit(b,editB,base,{...added,opacity:110}),{status:400});
  await assert.rejects(commit(b,editB,base,{...added,source:"body"}),{status:400});
  const decorated = await commit(b,editB,base,{...added,opacity:70});
  assert.equal(decorated.canvas[1].opacity,70);
  assert.equal(decorated.canvas[1].scale,20);
  assert.notEqual(decorated.canvas[1].owner,sent.author_id);
  assert.equal(decorated.canvas[1].color,added.color);
  assert.equal(decorated.body,sent.body);
  const editC = await openCanvas(c);
  await assert.rejects(commit(c,editC,base,{...added,opacity:100}),{status:400});
  await assert.rejects(commit(c,editC,base),{status:400});
  await assert.rejects(commit(c,editC,added,base),{status:400});
  await call(c,"canvas-release",editC);
  const editA = await openCanvas(a);
  await assert.rejects(commit(b,editB,base),{status:400});
  await assert.rejects(commit(a,editA,base,{...added,text:"changed"}),{status:400});
  await assert.rejects(commit(a,editA,base,{...added,color:"#ffffff"}),{status:400});
  await assert.rejects(commit(a,{...editA,revision:0},base),{status:400});
  assert.equal((await commit(a,editA,base)).canvas,null);
  await assert.rejects(call(a,"canvas-open",{...targetCanvas,revision:editB.revision}),{status:400});
  const abandonedEdit = await openCanvas(a);
  await admin.collection("messages").update(sent.id, {canvasLease:JSON.stringify({person:sent.author_id,token:abandonedEdit.token,until:1})});
  await assert.rejects(commit(a,abandonedEdit,base),{status:400});
  const replacement = await openCanvas(b);
  await assert.rejects(call(a,"canvas-renew",abandonedEdit),{status:400});
  await call(a,"canvas-release",abandonedEdit);
  await assert.rejects(openCanvas(c),{status:400});
  await call(b,"canvas-release",replacement);
  await call(b, "toggle-reaction", { topicId: topic.id, messageId: sent.id, emoji: "👍" });
  await call(b, "toggle-reaction", { topicId: topic.id, messageId: sent.id, emoji: "❤️" });
  await call(a, "toggle-reaction", { topicId: topic.id, messageId: sent.id, emoji: "👍" });
  assert.equal((await call(b, "topic", { topicId: topic.id })).topic.unreadCount, unreadBeforeReactions);
  let reacted = (await call(b, "messages", { topicId: topic.id })).find((message) => message.id === sent.id);
  const reactionOverview = await call(b, "reaction-overview", { topicId: topic.id, messageId: sent.id });
  assert.equal(reactionOverview.length, 3);
  assert.ok(reactionOverview.some((entry) => entry.emoji === "❤️" && entry.mine && entry.member.displayName === "Cam"));
  assert.ok(reactionOverview.some((entry) => entry.emoji === "👍" && !entry.mine && entry.member.displayName === "Alex"));
  assert.deepEqual(reacted.reactions.find((reaction) => reaction.emoji === "👍"), { emoji: "👍", count: 2, mine: true });
  assert.equal(reacted.reactions.find((reaction) => reaction.emoji === "❤️").mine, true);
  await call(b, "toggle-reaction", { topicId: topic.id, messageId: sent.id, emoji: "👍" });
  reacted = (await call(b, "messages", { topicId: topic.id })).find((message) => message.id === sent.id);
  assert.deepEqual(reacted.reactions.find((reaction) => reaction.emoji === "👍"), { emoji: "👍", count: 1, mine: false });
  assert.ok((await call(b, "reaction-favorites")).includes("❤️"));
  await assert.rejects(call(b, "toggle-reaction", { topicId: topic.id, messageId: sent.id, emoji: "not emoji" }), { status: 400 });
  assert.equal((await call(a, "topic", { topicId: topic.id })).topic.latestMessageAt, sent.created_at);
  const totalUnread = (await call(b, "topics")).reduce((total, item) => total + item.unreadCount, 0);
  assert.deepEqual(queuedPushes, [{ notifications: [{ subscription, payload: { topicId: topic.id, title: "Plans", body: "Alex", unreadCount: totalUnread } }] }]);
  const device = { secret: "a".repeat(64), token: "x".repeat(100) };
  const android = (client, body) => client.send("/api/push/android", { method: "POST", body });
  await android(b, device);
  await assert.rejects(android(a, device), { status: 403 });
  device.token = "y".repeat(100);
  await b.send("/api/push/rotate", { method: "POST", body: device });
  await call(a, "save-profile", { displayName: "Alex renamed" });
  await call(a, "send", { topicId: topic.id, body: "Third" });
  assert.deepEqual(queuedPushes.at(-1).notifications[0].device, device);
  await android(b, { secret: device.secret, remove: true });
  await call(a, "send", { topicId: topic.id, body: "Fourth" });
  assert.equal(queuedPushes.at(-1).notifications.length, 1);
  await call(c, "send", { topicId: topic.id, body: "From Lee" });
  assert.equal(queuedPushes.at(-1).notifications[0].payload.body, "Alex, Lee");
  await call(b, "read", { topicId: topic.id, messageId: sent.id });
  await call(a, "send", { topicId: topic.id, body: "Fifth" });
  assert.equal(queuedPushes.at(-1).notifications[0].payload.body, "Alex renamed, Lee");
  let count = queuedPushes.length;
  await call(b, "set-notification-override", { topicId: topic.id, value: "off" });
  await call(a, "send", { topicId: topic.id, body: "Override off" });
  assert.equal(queuedPushes.length, count);
  await call(a, "update-details", { topicId: topic.id, title: "Plans", icon: "", autoArchiveAt: "2020-01-01T00:00:00Z" });
  assert.equal((await call(b, "topic", { topicId: topic.id })).topic.notificationOverride, "off");
  await call(b, "set-notification-override", { topicId: topic.id, value: "on" });
  await call(a, "send", { topicId: topic.id, body: "Override on while archived" });
  assert.equal(queuedPushes.length, ++count);
  await call(b, "set-notification-override", { topicId: topic.id, value: null });
  await call(a, "send", { topicId: topic.id, body: "Archived default off" });
  assert.equal(queuedPushes.length, count);
  await call(b, "set-notification-preferences", { archived: true });
  await call(a, "send", { topicId: topic.id, body: "Archived default on" });
  assert.equal(queuedPushes.length, ++count);
  await call(a, "update-details", { topicId: topic.id, title: "Plans", icon: "", autoArchiveAt: "" });
  const linked = await call(a, "create-topic", { title: "Linked", memberIds: [ghost.id] });
  const linkRequest = { topicId: topic.id, linkedTopics: [linked.id], clientRequestId: "attachment-only" };
  assert.equal((await call(a, "link-check", linkRequest)).warnings[0].excluded.length, 1);
  const pushBeforeLinks = queuedPushes.length;
  const shared = await call(a, "send", linkRequest);
  assert.equal((await call(a, "send", linkRequest)).id, shared.id);
  assert.equal(queuedPushes.length, pushBeforeLinks + 2);
  assert.equal(shared.attachments[0].title, "Linked");
  assert.equal(shared.attachments[0].backlink, undefined);
  const fromOther = (await call(b, "messages", { topicId: topic.id })).at(-1);
  assert.equal(fromOther.attachments[0].backlink, undefined);
  const backLinks = (await call(b, "messages", { topicId: linked.id })).filter((m) => m.kind === "user");
  assert.equal(backLinks.length, 1);
  assert.equal(backLinks[0].attachments[0].id, topic.id);
  assert.equal(backLinks[0].attachments[0].backlink, true);
  assert.equal(backLinks[0].is_unread, true);
  assert.deepEqual((await call(c, "messages", { topicId: topic.id })).at(-1).attachments, [{ type: "huddle" }]);
  await assert.rejects(call(c, "send", { ...linkRequest, clientRequestId: "no-access" }), { status: 400 });
  await call(b, "leave", { topicId: linked.id });
  const former = (await call(b, "messages", { topicId: topic.id })).at(-1).attachments[0];
  assert.equal(former.title, "Linked");
  assert.equal(former.id, undefined);
  assert.equal(former.memberIds, undefined);
  const another = await call(a, "create-topic", { title: "Another", memberIds: [otherGhost.id] });
  const multi = { topicId: topic.id, linkedTopics: [linked.id, another.id], clientRequestId: "multiple", body: "Only here" };
  await assert.rejects(call(a, "send", { ...multi, linkedTopics: [linked.id, topic.id] }), { status: 400 });
  assert.equal((await call(a, "send", multi)).attachments.length, 2);
  const reciprocal = (await call(c, "messages", { topicId: another.id })).at(-1);
  assert.equal(reciprocal.body, "");
  assert.equal(reciprocal.attachments[0].id, topic.id);
  assert.equal(reciprocal.attachments[0].backlink, true);
  const giphy = await call(a, "send", {topicId:topic.id, clientRequestId:"giphy-test", giphyIds:["abc123"]});
  assert.deepEqual(giphy.attachments, [{type:"giphy",id:"abc123"}]);
  assert.deepEqual((await call(b, "messages", {topicId:topic.id})).at(-1).attachments, [{type:"giphy",id:"abc123"}]);
  const source = {url:"https://media1.giphy.com/media/v1.token/abc123/200w.gif?rid=200w.gif&ct=g",poster:"https://media2.giphy.com/media/abc123/200w_s.gif",ratio:200/113};
  source.originalUrl = "https://media3.giphy.com/media/v1.token/abc123/giphy.gif?rid=giphy.gif&ct=g";
  const gifInput = {topicId:topic.id, clientRequestId:"gif-media-test", giphyIds:["abc123"], giphyMedia:[source]};
  await call(a, "send", gifInput);
  assert.deepEqual((await call(b, "messages", {topicId:topic.id})).at(-1).attachments, [{type:"giphy",id:"abc123",...source}]);
  await assert.rejects(call(a, "send", {...gifInput, clientRequestId:"bad-gif-url", giphyMedia:[{...source,url:"https://example.org/media/abc123/200w.gif"}]}));
  await assert.rejects(call(a, "send", {...gifInput, clientRequestId:"bad-original", giphyMedia:[{...source,originalUrl:"https://media.giphy.com/media/other/giphy.gif"}]}), {status:400});
  await assert.rejects(call(a, "send", {topicId:topic.id, clientRequestId:"bad-giphy", giphyIds:["../bad"]}), {status:400});
  assert.equal((await call(a, "messages", { topicId: linked.id })).filter((m) => m.kind === "user").length, 2);
  const photo = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4//8/AwAI/AL+KjR6AAAAAElFTkSuQmCC","base64");
  const webp = Buffer.from("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA","base64");
  const instant = "data:image/webp;base64,"+webp.toString("base64");
  async function upload(client, data, name, preview, strokes, tiers = false) {
    const form = new FormData();
    form.append("original", new Blob([data]), name);
    if (strokes) form.append("strokes",JSON.stringify(strokes));
    if (tiers) {
      form.append("instant",instant);
      for (const field of ["preview","detail"]) form.append(field,new Blob([webp],{type:"image/webp"}),field+".webp");
    }
    if (preview) form.append("preview", new Blob([preview], {type:"image/jpeg"}), "preview.jpg");
    form.append("width","720");
    form.append("height","1280");
    return client.send("/api/media/" + another.id, { method:"POST", body:form });
  }
  await assert.rejects(upload(b,photo,"photo.png"), {status:403});
  const documentForm = new FormData();
  const content = "<html>attachment</html>";
  documentForm.append("original", new Blob([content]), "report.html");
  documentForm.append("kind", "file");
  documentForm.append("displayName", "Project report.html");
  const doc = await a.send("/api/media/" + another.id, {method:"POST", body:documentForm});
  assert.equal(doc.type,"file");
  const docUrl = async client => url + "/api/files/media/" + doc.id + "/" + doc.original + "?token=" + await client.files.getToken();
  assert.equal((await fetch(await docUrl(a) + "&download=1")).ok, false);
  const docPost = await call(a,"send",{topicId:another.id,mediaIds:[doc.id],clientRequestId:"file-attachment"});
  assert.equal(docPost.attachments[0].name,"Project report.html");
  const fileSearch = {topicId:another.id,query:"REPORT.html"};
  assert.deepEqual((await call(c,"message-search",fileSearch)).ids,[docPost.id]);
  await assert.rejects(call(b,"message-search",fileSearch),{status:403});
  await assert.rejects(call(b,"message-window",{topicId:another.id,messageId:docPost.id}),{status:403});
  assert.equal(docPost.attachments[0].size,content.length);
  const mediaPage = (filter,before) => call(c,"media-page",{topicId:another.id,filter,before});
  await assert.rejects(call(b,"media-page",{topicId:another.id,filter:"gallery"}),{status:403});
  await assert.rejects(mediaPage("other"),{status:400});
  assert.equal((await mediaPage("files")).items[0].name,"Project report.html");
  assert.equal((await mediaPage("links")).items.find(x => x.type==="huddle").id,topic.id);
  const gifPage = await call(a,"media-page",{topicId:topic.id,filter:"gifs"});
  assert.equal(gifPage.items[0].poster,source.poster);
  assert.ok((await call(a,"media-page",{topicId:topic.id,filter:"links"})).items.some(x => x.body?.includes("https://example.org")));
  const docLink = await docUrl(c);
  assert.equal((await fetch(docLink)).ok,false);
  assert.equal((await fetch(await docUrl(b) + "&download=1")).ok,false);
  const downloaded = await fetch(docLink + "&download=1");
  assert.equal(downloaded.status,200);
  assert.match(downloaded.headers.get("content-disposition"),/^attachment;.*Project.*report\.html/);
  assert.equal(downloaded.headers.get("content-type"),"application/octet-stream");
  assert.equal(await downloaded.text(),content);
  const image = await upload(a,photo,"photo.png",null,null,true);
  assert.equal(image.instant,instant);
  assert.ok(image.preview.endsWith(".webp") && image.detail.endsWith(".webp"));
  assert.notEqual(image.preview,image.detail);
  assert.equal((await admin.collection("media").getOne(image.id)).bytes,photo.length+instant.length+2*webp.length);
  assert.equal(image.type,"photo");
  const mediaRequest = {topicId:another.id, mediaIds:[image.id],clientRequestId:"photo-only"};
  await assert.rejects(call(c,"send",mediaRequest), {status:400});
  const posted = await call(a,"send",mediaRequest);
  assert.equal(posted.gallery_root, null);
  const initialMedia = await mediaPage("previews");
  assert.equal(initialMedia.gallery.items[0].instant,instant);
  assert.equal(initialMedia.gallery.items[0].detail,image.detail);
  assert.deepEqual(initialMedia.gifs.items,[]);
  assert.equal(posted.attachments[0].instant,instant);
  assert.equal(posted.attachments[0].detail,image.detail);
  const detailUrl = async client => url+"/api/files/media/"+image.id+"/"+image.detail+"?token="+await client.files.getToken();
  assert.ok((await fetch(await detailUrl(c))).ok);
  assert.ok(!(await fetch(await detailUrl(b))).ok);
  await call(a,"delete-message",{topicId:another.id,messageId:docPost.id});
  assert.equal((await fetch(docLink + "&download=1")).ok,false);
  assert.equal((await call(c,"message-search",fileSearch)).total,0);
  assert.equal(posted.attachments[0].original,image.original);
  const mediaUrl = async (client) => url + "/api/files/media/" + image.id + "/" + image.original + "?token=" + await client.files.getToken();
  const allowed = await mediaUrl(c);
  assert.equal((await fetch(await mediaUrl(b))).ok,false);
  assert.equal((await fetch(allowed.split("?")[0])).ok,false);
  assert.equal((await fetch(allowed)).status,200);
  assert.equal(posted.attachments[0].width,720);
  assert.equal(posted.attachments[0].height,1280);
  const imageTarget = {topicId:another.id,messageId:posted.id};
  const sticker = await upload(c,photo,"sticker.png",Buffer.from([255,216,255,224,0]));
  const photoLayer = {...base,id:"photo"};
  const stickerLayer = {...base,id:"new-image",file:{id:sticker.id}};
  async function imageSession(client) {
    const {token,revision} = await call(client,"canvas-open",imageTarget);
    return {...imageTarget,token,revision};
  }
  await assert.rejects(b.send("/api/huddle/typing",{method:"POST",body:{topicId:another.id,typing:true}}),{status:403});
  await assert.rejects(imageSession(b),{status:403});
  const firstEdit = await imageSession(a);
  await assert.rejects(commit(a,firstEdit,photoLayer,stickerLayer),{status:400});
  await call(a,"canvas-release",firstEdit);
  async function saveRemix(edit, layers, width = 1, action = "canvas-save") {
    const form = new FormData();
    form.append("payload", JSON.stringify({...edit,layers,instant,previewSize:{width,height:1}}));
    form.append("warm",new Blob([webp],{type:"image/webp"}),"warm.webp");
    form.append("thumbnail",new Blob([webp],{type:"image/webp"}),"remix.webp");
    return call(c,action,form);
  }
  const composite = await saveRemix(await imageSession(c),[photoLayer,{...stickerLayer,flipX:true}]);
  assert.equal(composite.canvas[1].file.id,sticker.id);
  assert.equal(composite.canvas[1].flipX,true);
  assert.equal(composite.attachments.length,1);
  assert.equal(composite.canvas[1].file.original,sticker.original);
  const previewUrl = async (client, file) => url + "/api/files/media/" + file.id + "/" + file.preview + "?token=" + await client.files.getToken();
  const firstPreview = composite.canvasPreview;
  assert.equal(firstPreview.type,"remix");
  assert.equal(firstPreview.instant,instant);
  assert.notEqual(firstPreview.preview,firstPreview.detail);
  assert.equal((await admin.collection("media").getOne(firstPreview.id)).bytes,webp.length*2+instant.length);
  assert.ok(firstPreview.preview.endsWith(".webp"));
  const firstUrl = await previewUrl(a,firstPreview);
  assert.ok((await fetch(firstUrl)).ok);
  assert.ok(!(await fetch(await previewUrl(b,firstPreview))).ok);
  const pageWithRemix = await call(a,"messages",{topicId:another.id});
  assert.deepEqual(pageWithRemix.find(m => m.id === posted.id).canvasPreview,firstPreview);
  const nextEdit = await imageSession(c);
  const moved = [photoLayer,{...stickerLayer,x:10,flipX:false,flipY:true}];
  await assert.rejects(saveRemix(nextEdit,moved,1081),{status:400});
  assert.ok((await fetch(firstUrl)).ok);
  const copy = {...moved[1],id:"copy-image",x:26,opacity:0};
  const revised = await saveRemix(nextEdit,[...moved,copy],1080);
  assert.equal(revised.canvas[2].opacity,0);
  assert.equal(revised.canvas[2].file.id,sticker.id);
  assert.ok(!revised.canvas[1].flipX);
  assert.equal(revised.canvas[1].flipY,true);
  assert.notEqual(revised.canvasPreview.id,firstPreview.id);
  assert.ok(!(await fetch(firstUrl)).ok);
  const revisedUrl = await previewUrl(a,revised.canvasPreview);
  assert.ok((await fetch(revisedUrl)).ok);
  const stickerUrl = url + "/api/files/media/"+sticker.id+"/"+sticker.original+"?token="+await a.files.getToken();
  assert.ok((await fetch(stickerUrl)).ok);
  const ownerEdit = await imageSession(a);
  await assert.rejects(commit(a,ownerEdit,...moved,{...copy,id:"other-copy"}),{status:400});
  await assert.rejects(commit(a,ownerEdit,photoLayer,{...moved[1],flipY:false}),{status:400});
  const photoCopy = {...photoLayer,id:"copy-photo",source:"photo",x:16};
  const mirrored = await commit(a,ownerEdit,{...photoLayer,flipX:true,opacity:80},photoCopy,copy);
  assert.equal(mirrored.canvas[0].flipX,true);
  assert.equal(mirrored.canvas[0].opacity,80);
  assert.equal(mirrored.canvas[1].source,"photo");
  assert.ok((await fetch(stickerUrl)).ok);
  const restored = await commit(a,await imageSession(a),{...photoLayer,flipX:false,opacity:100});
  assert.equal(restored.canvas,null);
  assert.ok(!(await fetch(stickerUrl)).ok);
  assert.ok(!(await fetch(revisedUrl)).ok);
  const secondPhoto = await upload(a,photo,"second.png");
  // Avoid a wall-clock minute rollover during the grouping assertion.
  await admin.collection("messages").update(posted.id, {stamp:new Date().toISOString()});
  const secondPost = await call(a,"send",{...mediaRequest,mediaIds:[secondPhoto.id],clientRequestId:"second-photo"});
  assert.equal(secondPost.gallery_root,posted.id);
  await assert.rejects(imageSession(a),{status:400});
  const galleryTarget = {topicId:another.id,messageId:secondPost.id};
  const reaction = await call(c,"toggle-reaction",{...galleryTarget,emoji:"👍"});
  assert.equal(reaction.id,posted.id);
  const galleryPage = await call(c, "messages", { topicId: another.id, limit: 2 });
  assert.deepEqual(galleryPage.map(m => m.id), [posted.id, secondPost.id]);
  assert.deepEqual(galleryPage.map(m => m.attachments.map(file => file.id)), [[image.id], [secondPhoto.id]]);
  assert.deepEqual(galleryPage.map(m => m.reactions.length), [1, 0]);
  const galleryReply = await call(c,"send",{topicId:another.id,body:"Nice photos",replyToMessageId:secondPost.id});
  assert.equal(galleryReply.reply_to_message_id,posted.id);
  await call(a,"pin-message",galleryTarget);
  assert.equal((await call(a,"topic",{topicId:another.id})).topic.pinnedMessageId,posted.id);
  const searchPins = () => call(c,"message-search",{topicId:another.id,query:"nice photos",pins:true});
  assert.deepEqual((await searchPins()).ids,[]);
  await assert.rejects(call(c,"message-window",{topicId:another.id,messageId:original.id}),{status:400});
  const replyPin = {topicId:another.id,messageId:galleryReply.id};
  const pinIds = result => result.pinnedMessages.map(pin => pin.id);
  assert.deepEqual(pinIds(await call(c,"pin-message",replyPin)),[galleryReply.id,posted.id]);
  assert.deepEqual(pinIds(await call(a,"pin-message",galleryTarget)),[galleryReply.id,posted.id]);
  assert.deepEqual((await searchPins()).ids,[galleryReply.id]);
  const fromList = (await call(a,"topics")).find(t => t.id === another.id);
  assert.deepEqual(pinIds(fromList),[galleryReply.id,posted.id]);
  assert.equal(fromList.pinnedMessages[0].body,"Nice photos");
  assert.deepEqual(pinIds(await call(a,"pin-message",{...galleryTarget,pinned:false})),[galleryReply.id]);
  assert.deepEqual(pinIds(await call(a,"pin-message",galleryTarget)),[posted.id,galleryReply.id]);
  await call(a,"delete-message",galleryTarget);
  const remainingPins = (await call(c,"topic",{topicId:another.id})).topic;
  assert.equal(remainingPins.pinnedMessageId,galleryReply.id);
  assert.deepEqual(pinIds(remainingPins),[galleryReply.id]);
  assert.deepEqual(pinIds(await call(c,"pin-message",{topicId:another.id})),[]);
  const deleted = (await call(c,"messages",{topicId:another.id})).filter(m => [posted.id,secondPost.id].includes(m.id));
  assert.equal(deleted.length,2);
  assert.ok(deleted.every(m => m.deleted_at && !m.attachments.length));
  assert.equal((await fetch(allowed)).ok,false);
  const preview = Buffer.from([255, 216, 255, 224, ...Array(1000).fill(0)]);
  const video = Buffer.alloc(photo.length);
  video.write("ftypisom",4);
  const batch = [await upload(a,video,"poster.mp4",null,null,true)];
  assert.equal(batch[0].type,"video");
  assert.equal(batch[0].instant,instant);
  assert.ok(batch[0].preview !== batch[0].detail && batch[0].detail !== batch[0].original);
  while (batch.length < 30) batch.push(await upload(a, photo, "small.png"));
  const batchRequest = {topicId:another.id, mediaIds:batch.map(file => file.id), clientRequestId:"limit-test"};
  await assert.rejects(call(a, "send", {...batchRequest, mediaIds:[...batchRequest.mediaIds, image.id]}),
    error => error.status === 400 && error.response.message.includes("30"));
  // Simulate the boundary using server-side byte counts without uploading 250 MB in every test.
  const remaining = 250 * 1048576 - 29 * photo.length;
  await admin.collection("media").update(batch[1].id, {bytes:remaining + 1});
  await assert.rejects(call(a, "send", batchRequest),
    error => error.status === 400 && error.response.message.includes("250 MB"));
  await admin.collection("media").update(batch[1].id, {bytes:remaining});
  assert.equal((await call(a, "send", batchRequest)).attachments.length, 30);
  // A standalone canvas is a single message, with no synthetic base or empty draft.
  const canvasRequest = {topicId:another.id, clientRequestId:"new-canvas", replyToMessageId:galleryReply.id};
  const sendCanvas = layers => saveRemix(canvasRequest,layers,1,"send");
  const countBefore = (await call(c,"messages",{topicId:another.id})).length;
  await assert.rejects(sendCanvas([]), {status:400});
  await assert.rejects(sendCanvas([base]), {status:400});
  await assert.rejects(sendCanvas([{...added,text:"   "}]), {status:400});
  assert.equal((await call(c,"messages",{topicId:another.id})).length,countBefore);
  const drawingData = {version:1, scale:1, strokes:[{color:"#ff6262",width:5,points:[-5,0,5,0]}]};
  const canvasImage = await upload(c,photo,"canvas.png",null,drawingData);
  const layers = [added,{...stickerLayer,drawing:true,file:{id:canvasImage.id}}];
  await admin.collection("media").update(canvasImage.id, {bytes:250 * 1048576 + 1});
  await assert.rejects(sendCanvas(layers), error => error.status === 400 && error.response.message.includes("250 MB"));
  await admin.collection("media").update(canvasImage.id, {bytes:photo.length + Buffer.byteLength(JSON.stringify(drawingData))});
  layers.push({...layers[1],id:"new-copy",opacity:40});
  const standalone = await sendCanvas(layers);
  assert.equal(standalone.body,"");
  assert.deepEqual(standalone.attachments,[]);
  assert.equal(standalone.reply_to_message_id,galleryReply.id);
  assert.equal(standalone.canvas.length,3);
  assert.equal(standalone.canvas[2].file.id,canvasImage.id);
  assert.equal(standalone.canvas[1].drawing,true);
  const drawingFile = standalone.canvas[1].file;
  assert.match(drawingFile.strokes,/\.json$/);
  const drawingUrl = url + "/api/files/media/" + drawingFile.id + "/" + drawingFile.strokes;
  assert.equal((await fetch(drawingUrl)).ok,false);
  const drawingDownload = await fetch(drawingUrl + "?token=" + await c.files.getToken());
  assert.deepEqual(await drawingDownload.json(),drawingData);
  assert.equal(standalone.canvas[2].drawing,true);
  assert.ok(standalone.canvas.every(layer => layer.owner === standalone.author_id));
  assert.ok((await fetch(await previewUrl(a,standalone.canvasPreview))).ok);
  assert.equal((await sendCanvas(layers)).id,standalone.id);
  assert.equal((await call(a,"messages",{topicId:another.id})).length,countBefore+1);
  const canvasTarget = {topicId:another.id,messageId:standalone.id};
  const mediaGalleryPage = await mediaPage("gallery");
  assert.equal(mediaGalleryPage.items[0].type,"remix");
  assert.equal(mediaGalleryPage.items[0].id,standalone.canvasPreview.id);
  assert.equal(mediaGalleryPage.items[0].canvas,undefined);
  assert.equal((await call(a,"media-canvas",canvasTarget)).canvas.length,3);
  assert.equal(mediaGalleryPage.items.length,31);
  const newest = await call(c,"media-page",{topicId:another.id,filter:"gallery",limit:1});
  assert.equal(newest.items.length,1);
  assert.ok(newest.next);
  const olderMedia = await mediaPage("gallery",newest.next);
  assert.equal(olderMedia.items.length,30);
  assert.ok(olderMedia.items.every(item=>item.messageId!==standalone.id));
  assert.equal(olderMedia.next,null);
  assert.deepEqual((await mediaPage("files")).items,[]);
  const lease = await call(a,"canvas-open",canvasTarget);
  const session = {...canvasTarget,token:lease.token,revision:lease.revision};
  await assert.rejects(commit(a,session),{status:400});
  await assert.rejects(commit(a,session,{...added,x:3},layers[1]),{status:400});
  const remixed = await commit(a,session,...layers,{...added,id:"other-text",text:"Nice!"});
  assert.equal(remixed.canvas.length,4);
  assert.equal(remixed.canvas[1].drawing,true);
  assert.notEqual(remixed.canvas[3].owner,standalone.author_id);
  // Exercise the actual quota with small fixtures in the isolated test database.
  db = new DatabaseSync(join(dir,"data.db"));
  const pressure = await upload(a,photo,"pressure.png");
  const usage = () => db.prepare(`SELECT
    (SELECT coalesce(sum(bytes),0) FROM media) +
    (SELECT coalesce(sum(assetBytes),0) FROM messages) +
    (SELECT coalesce(sum(bytes),0) FROM link_preview_cache) AS total`).get().total;
  const cap = 100_000_000_000;
  const fill = () => {
    const used = db.prepare("SELECT bytes FROM media WHERE id=?").get(pressure.id).bytes;
    db.prepare("UPDATE media SET bytes=? WHERE id=?").run(cap-usage()+used,pressure.id);
    assert.equal(usage(),cap);
  };
  const mediaId = db.prepare("SELECT id FROM _collections WHERE name='media'").get().id;
  const pathOf = (id,name) => join(dir,"storage",mediaId,id,name);
  const pngPath = pathOf(canvasImage.id,canvasImage.original);
  const originalPath = pathOf(batch[0].id,batch[0].original);
  const jsonPath = pathOf(canvasImage.id,drawingFile.strokes);
  const thumbPath = pathOf(batch[0].id,batch[0].preview);
  const detailPath = pathOf(batch[0].id,batch[0].detail);
  assert.ok([pngPath,jsonPath,thumbPath,detailPath].every(existsSync));
  assert.equal(db.prepare("SELECT assetBytes FROM messages WHERE id=?").get(remixed.id).assetBytes,
    Buffer.byteLength(JSON.stringify(remixed.canvas)));
  assert.ok(db.prepare("SELECT bytes FROM link_preview_cache").get().bytes > 0);
  db.prepare("UPDATE link_preview_cache SET stamp='2000'").run();
  assert.equal((await snapshot(b,original)).preview.description,"version 1");
  fill();
  await a.send("/api/link-preview",{method:"POST",body:{url:"https://example.org/overflow",key:nextPreview()}});
  assert.equal(usage(),cap);
  assert.equal(db.prepare("SELECT count(*) AS n FROM link_preview_cache").get().n,1);
  await upload(a,photo,"incoming.png");
  assert.ok(usage()<=cap);
  assert.equal(db.prepare("SELECT count(*) AS n FROM link_preview_cache").get().n,0);
  assert.ok(existsSync(thumbPath));
  assert.deepEqual(await snapshot(b,original),{});
  assert.equal(db.prepare("SELECT previewId FROM messages WHERE id=?").get(original.id).previewId,"");
  // The active editing lease protects an otherwise oldest canvas.
  db.prepare("UPDATE messages SET assetStamp='2000' WHERE id=?").run(remixed.id);
  db.prepare("UPDATE media SET stamp='2001' WHERE id=?").run(batch[0].id);
  const held = await call(a,"canvas-open",canvasTarget);
  fill();
  await upload(a,photo,"new.png");
  assert.ok(usage()<=cap);
  // PocketBase unlinks files asynchronously after committing the transaction.
  async function assertRemoved(...paths) {
    for (let i=0;i<100 && paths.some(existsSync);i++) await new Promise(resolve => setTimeout(resolve,20));
    for (const path of paths) assert.equal(existsSync(path),false,path);
  }
  await assertRemoved(thumbPath,detailPath,originalPath);
  assert.equal(db.prepare("SELECT instant FROM media WHERE id=?").get(batch[0].id).instant,"");
  assert.ok(existsSync(pngPath));
  await call(a,"canvas-release",{...canvasTarget,token:held.token});
  fill();
  await upload(a,photo,"newer.png");
  assert.ok(usage()<=cap);
  await assertRemoved(pngPath,jsonPath);
  const expired = (await call(a,"messages",{topicId:another.id})).find(m=>m.id===standalone.id);
  assert.equal(expired.expiredAsset,"Canvas");
  assert.equal(expired.canvas,null);
  assert.equal(expired.canvasPreview,null);
  assert.equal(expired.reply_to_message_id,galleryReply.id);
  assert.ok(!expired.deleted_at);
  // A text caption survives eviction of a GIF, even when the upload spans several batches.
  const captioned = await call(a,"send",{...gifInput,body:"Keep this text",clientRequestId:"quota-gif"});
  db.prepare("UPDATE messages SET assetStamp='1999' WHERE id=?").run(captioned.id);
  const insert = db.prepare("INSERT INTO link_preview_cache(key,stamp,bytes,payload) VALUES (?, ?, 2, '{}')");
  const stamp = new Date(Date.now()-60000).toISOString();
  for (let i=0;i<128;i++) insert.run("test-"+i,stamp);
  fill();
  await upload(a,photo,"large-preview.png",preview);
  assert.ok(usage()<=cap);
  const kept = db.prepare("SELECT body,expiredAsset,giphyMedia,giphyIds FROM messages WHERE id=?").get(captioned.id);
  assert.equal(kept.body,"Keep this text");
  assert.equal(kept.expiredAsset,"GIF");
  assert.equal(kept.giphyMedia+kept.giphyIds,"");
  assert.equal(db.prepare("SELECT count(*) AS n FROM link_preview_cache").get().n,0);
  db.prepare("UPDATE media SET bytes=? WHERE id=?").run(photo.length,pressure.id);
  await call(c,"delete-message",canvasTarget);

  const pushCount = queuedPushes.length;
  await b.send("/api/push/unsubscribe", { method: "POST", body: { endpoint: subscription.endpoint } });
  const replySource = await call(a, "send", { topicId: topic.id, body: "Another message" });
  await call(a, "send", { topicId: topic.id, body: "Reply", replyToMessageId: replySource.id });
  const replies = await call(b, "messages", { topicId: topic.id, limit: 2 });
  assert.equal(replies.at(-1).reply_preview.body, "Another message");
  assert.equal(queuedPushes.length, pushCount);
  const newGhost = await call(a, "add-contact", { identifier: "#60" });
  await call(a, "update-members", { topicId: topic.id, memberIds: [ghost.id, otherGhost.id, newGhost.id] });
  let currentTopic = (await call(a, "topic", { topicId: topic.id })).topic;
  assert.ok(currentTopic.memberIds.includes(newGhost.id));
  await call(a, "update-details", { topicId: topic.id, title: "Updated plans", icon: "", autoArchiveAt: "" });
  currentTopic = (await call(a, "topic", { topicId: topic.id })).topic;
  assert.ok(currentTopic.memberIds.includes(newGhost.id));
  await call(a, "update-members", { topicId: topic.id, memberIds: [ghost.id, otherGhost.id] });
  currentTopic = (await call(a, "topic", { topicId: topic.id })).topic;
  assert.equal(currentTopic.title, "Updated plans");
  assert.ok(!currentTopic.memberIds.includes(newGhost.id));
  const beforeActivity = await call(b, "messages", { topicId: topic.id });
  await call(b, "read", { topicId: topic.id, messageId: beforeActivity.at(-1).id });
  await call(a, "update-details", { topicId: topic.id, title: "Plans renamed", icon: "", autoArchiveAt: "" });
  assert.equal((await call(b, "topic", { topicId: topic.id })).topic.unreadCount, 0);
  const activity = (await call(b, "messages", { topicId: topic.id })).at(-1);
  assert.equal(activity.kind, "system");
  assert.equal(activity.is_unread, false);
  await assert.rejects(call(b, "toggle-reaction", { topicId: topic.id, messageId: activity.id, emoji: "👍" }), { status: 400 });
  await call(a, "send", { topicId: topic.id, body: "Unread message" });
  assert.equal((await call(b, "topic", { topicId: topic.id })).topic.unreadCount, 1);
  await call(c, "leave", { topicId: topic.id });
  await assert.rejects(call(c, "toggle-reaction", { topicId: topic.id, messageId: sent.id, emoji: "👍" }), { status: 403 });
  await assert.rejects(call(c, "reaction-overview", { topicId: topic.id, messageId: sent.id }), { status: 403 });
  await assert.rejects(c.collection("message_reactions").getFullList(), { status: 403 });
  const profile = await call(b, "profile");
  assert.equal(profile.id, ghost.id);
  assert.equal((await call(b, "topics"))[0].id, topic.id);
  assert.ok((await call(b, "messages", { topicId: topic.id })).some((m) => m.body === "Hello"));
  // Let the setup and upload requests leave PocketBase's 300 requests / 10s window.
  await new Promise(resolve => setTimeout(resolve,Math.max(0,10100-(Date.now()-startedAt))));
  // Exercise more than one related-record batch and a page boundary.
  for (let i = 0; i < 65; i++) await call(a, "send", { topicId: topic.id, body: "Page " + i });
  const history = await call(b, "messages", { topicId: topic.id });
  assert.deepEqual(history.slice(-65).map(m => m.body), Array.from({ length: 65 }, (_, i) => "Page " + i));
  assert.deepEqual(history.find(m => m.id === sent.id).reactions, reacted.reactions);
  const previous = await call(b, "messages", { topicId: topic.id, beforeId: history.at(-1).id, limit: 64 });
  assert.deepEqual(previous, history.slice(-65, -1));
  const search = query => call(b,"message-search",{topicId:topic.id,query});
  assert.deepEqual((await search("PAGE ")).ids.slice(0,65),history.slice(-65).reverse().map(m=>m.id));
  assert.equal((await search("Page %_")).total,0);
  const windowAt = (messageId,direction) => call(b,"message-window",{topicId:topic.id,messageId,direction});
  const around = await windowAt(history.at(-32).id,"around");
  assert.deepEqual(around.messages.map(m=>m.id),history.slice(-57,-6).map(m=>m.id));
  assert.ok(around.older && around.newer);
  const earlier = await windowAt(around.messages[0].id,"older");
  const later = await windowAt(around.messages.at(-1).id,"newer");
  assert.equal(earlier.messages.at(-1).id,history.at(-58).id);
  assert.deepEqual(later.messages.map(m=>m.id),history.slice(-6).map(m=>m.id));
  assert.equal(later.newer,false);
  const pollInput = {topicId:topic.id,body:"Dinner?",clientRequestId:crypto.randomUUID(),
    poll:{multiple:false, answers:[{text:"Pizza",emoji:"🍕"},{text:"Tacos"}],votes:{fake:[0]},ended:true}};
  for (const answers of [[{text:"Only"}],[{text:"A"},{text:"  "}],[{text:"A"},{text:"B",emoji:"invalid"}]]) {
    await assert.rejects(call(a,"send",{...pollInput,poll:{multiple:true,answers}}),{status:400});
  }
  const single = await call(a,"send",pollInput);
  assert.deepEqual((await search("pizza")).ids,[single.id]);
  assert.deepEqual(single.poll.votes,{});
  assert.equal(single.poll.ended,false);
  assert.equal((await call(a,"send",pollInput)).id,single.id);
  const targetPoll = {topicId:topic.id,messageId:single.id};
  for (const action of ["edit","pin-message","canvas-open"])
    await assert.rejects(call(a,action,{...targetPoll,body:"Changed"}), {status:400});
  await assert.rejects(call(b,"end-poll",targetPoll),{status:403});
  await assert.rejects(call(c,"vote",{...targetPoll,choices:[0]}),{status:403});
  for (const choices of [[0,1],[1,1],[2],[-1],["0"]])
    await assert.rejects(call(b,"vote",{...targetPoll,choices}),{status:400});
  const vote = choices => call(b,"vote",{...targetPoll,choices});
  assert.deepEqual((await vote([1])).poll.votes[ghost.id].choices,[1]);
  await assert.rejects(vote([0]),{status:400});
  const multiPoll = await call(a,"send",{...pollInput,clientRequestId:crypto.randomUUID(),poll:{...pollInput.poll,multiple:true}});
  const pins = async () => (await call(b,"topic",{topicId:topic.id})).topic.activePolls;
  const listPolls = (await call(b,"topics")).find(t => t.id === topic.id);
  assert.ok(!("latestPoll" in listPolls));
  assert.deepEqual(listPolls.activePolls,await pins());
  assert.deepEqual((await pins()).map(p => [p.id,p.voted]),[[multiPoll.id,false],[single.id,true]]);
  assert.deepEqual((await vote([])).poll.votes,{});
  assert.deepEqual((await vote([0])).poll.votes[ghost.id].choices,[0]);
  await call(a,"end-poll",targetPoll);
  await assert.rejects(vote([0]),{status:400});
  assert.equal((await pins()).length,1);
  const multiTarget = {...targetPoll,messageId:multiPoll.id};
  await Promise.all([call(a,"vote",{...multiTarget,choices:[1]}),call(b,"vote",{...multiTarget,choices:[0,1]})]);
  await assert.rejects(call(b,"vote",{...multiTarget,choices:[0]}),{status:400});
  const polls = (await call(a,"messages",{topicId:topic.id,limit:2})).map(m=>m.poll);
  assert.equal(polls[0].ended,true);
  assert.deepEqual(polls[1].votes[ghost.id].choices,[0,1]);
  assert.deepEqual(polls[1].votes[sender].choices,[1]);
  await call(a,"delete-message",multiTarget);
  assert.deepEqual(await pins(),[]);
  const eventData = {title:"Game night",memberIds:[ghost.id],trackParticipation:true};
  const event = await call(a,"create-topic",eventData);
  const eventId = {topicId:event.id};
  const currentEvent = async () => (await call(a,"topic",eventId)).topic;
  const round = {...eventId,roundId:event.participation.id};
  const respond = (pb,status,note = "") => call(pb,"respond",{...round,status,note});
  assert.deepEqual(event.participation.answers,{});
  await assert.rejects(respond(c,"going"),{status:403});
  await assert.rejects(call(c,"reset-participation",round),{status:403});
  await assert.rejects(respond(a,"going","x".repeat(101)),{status:400});
  await assert.rejects(respond(a,"declined","no"),{status:400});
  await b.send("/api/push/subscribe",{method:"POST",body:subscription});
  await android(b,device);
  const beforeResponses = queuedPushes.length;
  await respond(b,"going","Snacks");
  assert.equal(queuedPushes.length,beforeResponses);
  await respond(a,"declined");
  assert.equal(queuedPushes.length,beforeResponses+1);
  const alert = queuedPushes.at(-1).notifications[0].payload;
  assert.equal(queuedPushes.at(-1).notifications.length,2);
  assert.equal(alert.participation,true);
  assert.equal(alert.body,"Everyone has responded. 1 of 2 are going.");
  await respond(a,"going");
  await respond(b,"going","Drinks");
  assert.equal((await currentEvent()).participation.answers[ghost.id].note,"Drinks");
  assert.equal(queuedPushes.length,beforeResponses+1);
  await call(b,"leave",eventId);
  assert.equal((await currentEvent()).participation.answers[ghost.id],undefined);
  const inviteBack = () => call(a,"update-topic",{...eventId,...eventData,additions:[ghost.id]});
  await assert.rejects(call(a,"update-topic",{...eventId,...eventData,additions:[]}),{status:400});
  const invitationStatus = async () => (await call(a,"invitation-options",eventId))[ghost.id];
  const invitation = async () => (await call(b,"abandoned")).find(t=>t.id===eventId.topicId).invitation;
  const badge = async () => (await call(b,"invitation-badge")).unseen.includes(eventId.topicId);
  assert.equal(await invitationStatus(),"invite");
  assert.equal((await inviteBack()).memberIds.includes(ghost.id),false);
  assert.equal(await invitationStatus(),"pending");
  await assert.rejects(call(b,"messages",eventId),{status:403});
  await assert.rejects(inviteBack(),{status:400});
  const firstInvite = await invitation();
  assert.ok(firstInvite.from);
  assert.equal(await badge(),true);
  await call(b,"see-invitations",{ids:[firstInvite.id]});
  assert.equal(await badge(),false);
  assert.equal((await invitation()).id,firstInvite.id);
  await call(b,"ignore-invitation",{...eventId,invitationId:firstInvite.id});
  assert.equal(await invitationStatus(),"unavailable");
  await assert.rejects(inviteBack(),{status:400});
  await call(b,"rejoin",eventId);
  await call(b,"leave",eventId);
  await inviteBack();
  await assert.rejects(call(b,"ignore-invitation",{...eventId,invitationId:firstInvite.id}),{status:400});
  await call(b,"ignore-invitation",{...eventId,invitationId:(await invitation()).id,silence:true});
  await assert.rejects(inviteBack(),{status:400});
  assert.equal(await invitation(),undefined);
  await call(b,"rejoin",eventId);
  assert.equal((await currentEvent()).participation.answers[ghost.id],undefined);
  await respond(b,"going");
  assert.equal(queuedPushes.length,beforeResponses+1);
  const reset = await call(b,"reset-participation",round);
  assert.deepEqual(reset.participation.answers,{});
  await assert.rejects(respond(a,"going"),{status:400});
  round.roundId = reset.participation.id;
  await call(b,"set-notification-override",{...eventId,value:"off"});
  await respond(b,"declined");
  await respond(a,"going");
  assert.equal(queuedPushes.length,beforeResponses+1);
  await call(a,"update-members",{...eventId,memberIds:[ghost.id,otherGhost.id]});
  assert.equal((await currentEvent()).participation.answers[otherGhost.id],undefined);
  await call(b,"set-notification-override",{...eventId,value:"on"});
  await respond(c,"going");
  assert.equal(queuedPushes.length,beforeResponses+2);
  await call(a,"update-topic",{...round,...eventData,trackParticipation:false});
  assert.equal((await currentEvent()).participation,null);
  const readded = await call(a,"update-members",{...eventId,memberIds:[ghost.id,otherGhost.id]});
  assert.ok(readded.memberIds.includes(otherGhost.id));
  await assert.rejects(respond(b,"going"),{status:400});
  const memberships = await b.collection("memberships").getFullList();
  assert.equal(memberships[0].person, ghost.id);
  let duplicateError;
  try { await create(anon, "#2", "Duplicate"); } catch (error) { duplicateError = error; }
  let inviteError;
  try { await create(anon, "#9", "Invalid", "bad"); } catch (error) { inviteError = error; }
  assert.equal(duplicateError.status, 400);
  assert.deepEqual(duplicateError.response, inviteError.response);
  await assert.rejects(call(b, "add-contact", { identifier: "@alex" }), { status: 400 });
  await call(b, "save-profile", { displayName: "Cam updated", phoneNumber: "#99" });
  assert.equal((await call(b, "profile")).phoneNumber, "#2");
  await admin.collection("registration_settings").update(setting.id, { secret: "new-secret" });
  await assert.rejects(create(anon, "#3", "Lee"), { status: 400 });
  await create(anon, "#3", "Lee", "new-secret");
  await admin.collection("registration_settings").update(setting.id, { enabled: false });
  await assert.rejects(create(anon, "#4", "Disabled", "new-secret"), { status: 400 });
  for (let i = 0; i < 12; i++) {
    try { await create(anon, "#5", "Limited", "bad"); }
    catch (error) { if (error.status === 429) break; if (i === 11) throw error; }
  }
  await assert.rejects(create(anon, "#5", "Limited", "bad"), { status: 429 });
  for (let i = 0; i < 21; i++) {
    try { await anon.collection("users").authWithPassword("#1", "wrong-password"); }
    catch (error) { if (error.status === 429) break; if (i === 20) throw error; }
  }
  await assert.rejects(anon.collection("users").authWithPassword("#1", "wrong-password"), { status: 429 });
  console.log("PocketBase registration, ghost upgrade, access and rotation checks passed.");
} catch (error) {
  console.error(error.status, JSON.stringify(error.response) ?? error.message, error.stack);
  process.exitCode = 1;
} finally {
  db?.close();
  const done = once(server, "exit");
  server.kill();
  await done;
  await new Promise((resolve) => push.close(resolve));
  await rm(dir, { recursive: true, force: true });
}
