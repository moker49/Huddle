migrate((app) => {
  const pageSize = 200;
  for (let offset = 0; ; offset += pageSize) {
    const huddles = app.findRecordsByFilter("huddles", "", "id", pageSize, offset);
    for (const huddle of huddles) {
      const recovered = [];
      for (let messageOffset = 0; ; messageOffset += pageSize) {
        const messages = app.findRecordsByFilter(
          "messages",
          "topic={:topic} && (activity='huddle_created' || activity='title_updated') && deleted=''",
          "seq",
          pageSize,
          messageOffset,
          { topic: huddle.id },
        );
        for (const message of messages) {
          const prefix = message.getString("authorName") +
            (message.getString("activity") === "huddle_created" ? " created " : " renamed the huddle to ");
          const body = message.getString("body");
          if (!body.startsWith(prefix)) continue;
          const title = body.slice(prefix.length).trim();
          if (title && title.length <= 80) recovered.push(title);
        }
        if (messages.length < pageSize) break;
      }
      let existing;
      try { existing = JSON.parse(huddle.getString("titleHistory") || "[]"); }
      catch (_) { existing = []; }
      if (!Array.isArray(existing)) existing = [];
      const current = huddle.getString("title");
      // The last event names the current title. Earlier occurrences may be historical.
      if (recovered[recovered.length - 1] === current) recovered.pop();
      const history = [];
      for (const title of recovered.concat(existing)) {
        if (typeof title !== "string" || !title.trim()) continue;
        const index = history.indexOf(title);
        if (index !== -1) history.splice(index, 1);
        history.push(title);
      }
      if (history.length) {
        huddle.set("titleHistory", JSON.stringify(history));
        app.save(huddle);
      }
    }
    if (huddles.length < pageSize) break;
  }
}, () => {
  // Keep recovered history when rolling back this data migration.
});
