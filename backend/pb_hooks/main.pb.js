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
        const notifications = [];
        const huddle = e.app.findRecordById("huddles", result.huddle_id);
        for (const member of members) {
          const authors = [];
          const seen = new Set();
          let after = member.getInt("readThrough");
          while (authors.length < 3) {
            const unread = e.app.findRecordsByFilter("messages", "topic={:topic} && seq>{:after} && author!={:owner} && activity='' && deleted=''", "seq", 100, 0, { topic: result.huddle_id, after, owner: member.getString("person") });
            for (const message of unread) {
              const author = message.getString("author");
              if (!seen.has(author)) {
                seen.add(author);
                authors.push(message.getString("authorName"));
                if (authors.length === 3) break;
              }
            }
            if (unread.length < 100) break;
            after = unread[unread.length - 1].getInt("seq");
          }
          if (!authors.length) continue;
          const payload = { topicId: result.huddle_id, body: huddle.getString("title") + " · " + authors.join(", ") };
          const records = e.app.findRecordsByFilter("push_subscriptions", "owner={:owner}", "", 0, 0, { owner: member.getString("person") });
          for (const record of records) notifications.push({ subscription: { endpoint: record.getString("endpoint"), keys: { p256dh: record.getString("p256dh"), auth: record.getString("auth") } }, payload });
        }
        if (notifications.length) $http.send({ url: "http://127.0.0.1:8092/send", method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notifications }), timeout: 3 });
      } catch (error) { console.log("Push delivery could not be queued."); }
    }
    return e.json(200, result ?? {});
  },
  $apis.requireAuth("users"),
);
