routerAdd("GET", "/api/push/key", (e) => {
  const response = $http.send({ url: "http://127.0.0.1:8092/key", timeout: 3 });
  if (response.statusCode !== 200) throw new InternalServerError("Notifications unavailable.");
  return e.json(200, response.json);
}, $apis.requireAuth("users"));

routerAdd("POST", "/api/push/subscribe", (e) => {
  const body = e.requestInfo().body;
  const endpoint = typeof body.endpoint === "string" ? body.endpoint : "";
  const keys = body.keys || {};
  if (!/^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)\//i.test(endpoint) || endpoint.length > 2048 ||
      typeof keys.p256dh !== "string" || !/^[A-Za-z0-9_-]{87}$/.test(keys.p256dh) ||
      typeof keys.auth !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(keys.auth))
    throw new BadRequestError("Invalid notification subscription.");
  const owner = e.auth.getString("principal");
  e.app.runInTransaction((tx) => {
    let record = tx.findRecordsByFilter("push_subscriptions", "endpoint={:endpoint}", "", 1, 0, { endpoint })[0];
    if (record && record.getString("owner") !== owner) throw new ForbiddenError("Subscription belongs to another account.");
    if (!record) record = new Record(tx.findCollectionByNameOrId("push_subscriptions"));
    record.set("owner", owner); record.set("endpoint", endpoint);
    record.set("p256dh", keys.p256dh); record.set("auth", keys.auth);
    tx.save(record);
  });
  return e.json(200, { ok: true });
}, $apis.requireAuth("users"));

routerAdd("POST", "/api/push/unsubscribe", (e) => {
  const endpoint = e.requestInfo().body.endpoint;
  if (typeof endpoint === "string") {
    const records = e.app.findRecordsByFilter("push_subscriptions", "owner={:owner} && endpoint={:endpoint}", "", 1, 0, { owner: e.auth.getString("principal"), endpoint });
    for (const record of records) e.app.delete(record);
  }
  return e.json(200, { ok: true });
}, $apis.requireAuth("users"));

routerAdd("POST", "/api/push/android", e => {
  const { token, secret, remove } = e.requestInfo().body;
  if (typeof secret !== "string" || !/^[a-f0-9]{64}$/.test(secret)) throw new BadRequestError();
  const owner = e.auth.getString("principal");
  if (!remove && !$http.send({ url: "http://127.0.0.1:8092/key", timeout: 3 }).json.android)
    throw new BadRequestError("Android push is not configured.");
  e.app.runInTransaction(tx => {
    let device = tx.findRecordsByFilter("android_devices", "secret={:secret}", "", 1, 0, { secret })[0];
    if (device && device.getString("owner") !== owner) throw new ForbiddenError();
    if (remove) {
      if (device) tx.delete(device);
      return;
    }
    if (typeof token !== "string" || !/^[\w:-]{32,2048}$/.test(token)) throw new BadRequestError();
    if (!device) device = new Record(tx.findCollectionByNameOrId("android_devices"));
    device.set("owner", owner);
    device.set("secret", secret);
    device.set("token", token);
    tx.save(device);
  });
  return e.json(200, { ok: true });
}, $apis.requireAuth("users"));

// A rotating FCM token can be replaced while the WebView is closed.
routerAdd("POST", "/api/push/rotate", e => {
  const { secret, token } = e.requestInfo().body;
  if (typeof secret !== "string" || !/^[a-f0-9]{64}$/.test(secret) ||
      typeof token !== "string" || !/^[\w:-]{32,2048}$/.test(token)) throw new BadRequestError();
  e.app.runInTransaction(tx => {
    const device = tx.findRecordsByFilter("android_devices", "secret={:secret}", "", 1, 0, { secret })[0];
    if (device) {
      device.set("token", token);
      tx.save(device);
    }
  });
  return e.json(200, { ok: true });
});
