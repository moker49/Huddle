routerAdd(
  "POST",
  "/api/huddle/{action}",
  (e) => {
    const action = e.request.pathValue("action");
    let input = e.requestInfo().body;
    let thumbnail;
    if ((action === "canvas-save" || action === "send") && e.request.multipartForm?.file?.thumbnail) {
      const files = e.findUploadedFiles("thumbnail");
      if (files.length !== 1 || files[0].size > 524288) throw new BadRequestError("Invalid remix thumbnail.");
      thumbnail = {file:files[0], warm:e.request.multipartForm.file.warm && e.findUploadedFiles("warm")[0]};
      try { input = JSON.parse(input.payload); }
      catch { throw new BadRequestError("Invalid remix data."); }
    }
    const handle = require(__hooks + "/huddle.js");
    let result;
    e.app.runInTransaction((tx) => {
      result = handle(tx, e.auth.getString("principal"), action, input, thumbnail);
    });
    const completion = action === "respond" && result.completion;
    if (completion || (action === "send" && result && result.huddle_id && !result.already_sent)) {
      const destinations = completion ? [input.topicId] :
        [result.huddle_id, ...result.attachments.filter(item => item.type === "huddle").map(link => link.id)];
      for (const topicId of destinations) {
        try {
          const members = e.app.findRecordsByFilter("memberships", "topic={:topic} && status='active' && person!={:sender}", "", 0, 0, { topic: topicId, sender: e.auth.getString("principal") });
          const notifications = [];
          const huddle = e.app.findRecordById("huddles", topicId);
          for (const member of members) {
            const ownerId = member.getString("person");
            const preference = e.app.findRecordsByFilter("notification_preferences", "person={:person}", "", 1, 0, { person: ownerId })[0];
            const archive = huddle.getString("archive");
            const archived = !!archive && !Number.isNaN(new Date(archive).getTime()) && new Date(archive).getTime() <= Date.now();
            const override = member.getString("notificationOverride");
            const enabled = override === "on" ? true : override === "off" ? false : (preference ? preference.getBool(archived ? "archived" : "active") : !archived);
            if (!enabled) continue;
            const authors = [];
            const seen = new Set();
            let after = member.getInt("readThrough");
            while (!completion && authors.length < 4) {
              const unread = e.app.findRecordsByFilter("messages", "topic={:topic} && seq>{:after} && author!={:owner} && activity='' && deleted=''", "seq", 100, 0, { topic: topicId, after, owner: member.getString("person") });
              for (const message of unread) {
                const author = message.getString("author");
                if (!seen.has(author)) {
                  seen.add(author);
                  authors.push(message.getString("authorName"));
                  if (authors.length === 4) break;
                }
              }
              if (unread.length < 100) break;
              after = unread[unread.length - 1].getInt("seq");
            }
            if (!completion && !authors.length) continue;
            const owner = member.getString("person");
            const active = e.app.findRecordsByFilter("memberships", "person={:owner} && status='active'", "", 0, 0, { owner });
            let unreadCount = 0;
            for (const membership of active) {
              unreadCount += e.app.countRecords("messages", $dbx.exp("topic = {:topic} AND seq > {:read} AND author != {:owner} AND activity = ''", { topic: membership.getString("topic"), read: membership.getInt("readThrough"), owner }));
            }
            const payload = { topicId, title:huddle.getString("title"), unreadCount };
            if (completion) {
              payload.participation = true;
              payload.body = "Everyone has responded. " + completion.going + " of " + completion.total + " are going.";
            } else payload.body = result.poll ? "📊 " + result.body : authors.join(", ");
            for (const device of e.app.findRecordsByFilter("android_devices", "owner={:owner}", "", 0, 0, { owner })) {
              notifications.push({ device: { token: device.getString("token"), secret: device.getString("secret") }, payload });
            }
            const records = e.app.findRecordsByFilter("push_subscriptions", "owner={:owner}", "", 0, 0, { owner: member.getString("person") });
            for (const record of records) notifications.push({ subscription: { endpoint: record.getString("endpoint"), keys: { p256dh: record.getString("p256dh"), auth: record.getString("auth") } }, payload });
          }
          if (notifications.length) $http.send({ url: "http://127.0.0.1:8092/send", method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notifications }), timeout: 3 });
        } catch (error) { console.log("Push delivery could not be queued."); }
      }
    }
    return e.json(200, result ?? {});
  },
  $apis.requireAuth("users"),
);
