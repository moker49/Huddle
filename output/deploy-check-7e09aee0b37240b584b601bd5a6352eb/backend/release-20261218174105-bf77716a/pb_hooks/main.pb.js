routerAdd(
  "POST",
  "/api/huddle/{action}",
  (e) => {
    const action = e.request.pathValue("action");
    const input = e.requestInfo().body;
    const handle = require(__hooks + "/huddle.js");
    let result;
    e.app.runInTransaction((tx) => {
      result = handle(tx, e.auth.getString("principal"), action, input);
    });
    if (action === "send" && result && result.huddle_id) {
      try {
        const members = e.app.findRecordsByFilter("memberships", "topic={:topic} && status='active' && person!={:sender}", "", 0, 0, { topic: result.huddle_id, sender: e.auth.getString("principal") });
        const subscriptions = [];
        for (const member of members) {
          const records = e.app.findRecordsByFilter("push_subscriptions", "owner={:owner}", "", 0, 0, { owner: member.getString("person") });
          for (const record of records) subscriptions.push({ endpoint: record.getString("endpoint"), keys: { p256dh: record.getString("p256dh"), auth: record.getString("auth") } });
        }
        if (subscriptions.length) $http.send({ url: "http://127.0.0.1:8092/send", method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subscriptions }), timeout: 3 });
      } catch (error) { console.log("Push delivery could not be queued."); }
    }
    return e.json(200, result ?? {});
  },
  $apis.requireAuth("users"),
);
