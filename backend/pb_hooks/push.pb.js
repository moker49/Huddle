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
