migrate((app) => {
  const media = app.findCollectionByNameOrId("media");
  for (const name of ["width", "height", "duration"]) media.fields.add(new NumberField({ name }));
  app.save(media);
  const messages = app.findCollectionByNameOrId("messages");
  messages.fields.add(new TextField({ name: "galleryRoot", max: 15 }));
  messages.addIndex("message_gallery", false, "galleryRoot", "");
  app.save(messages);

  // Retain each send for read receipts and retries. Anchor existing interactions to the first send.
  let last;
  for (let offset = 0; ; offset += 200) {
    const page = app.findRecordsByFilter("messages", "body='' && deleted='' && activity='' && reply='' && linkedTopics=''", "topic,seq", 200, offset);
    for (const row of page) {
      const topic = row.getString("topic");
      const seq = row.getInt("seq");
      const author = row.getString("author");
      const minute = row.getString("stamp").slice(0,16);
      if (!app.findRecordsByFilter("media", "message={:id}", "", 1, 0, {id:row.id}).length) continue;
      if (last && last.topic === topic && last.seq + 1 === seq && last.author === author && last.minute === minute) {
        const root = last.root;
        row.set("galleryRoot", root);
        app.save(row);
        for (const reaction of app.findRecordsByFilter("message_reactions", "message={:id}", "", 0, 0, {id:row.id})) {
          const other = app.findRecordsByFilter("message_reactions", "message={:root} && person={:person} && emoji={:emoji}", "", 1, 0,
            {root, person:reaction.getString("person"), emoji:reaction.getString("emoji")});
          if (other.length) app.delete(reaction);
          else { reaction.set("message", root); app.save(reaction); }
        }
        for (const reply of app.findRecordsByFilter("messages", "reply={:id}", "", 0, 0, {id:row.id})) {
          reply.set("reply", root);
          app.save(reply);
        }
        const h = app.findRecordById("huddles", topic);
        if (h.getString("pinnedMessage") === row.id) { h.set("pinnedMessage", root); app.save(h); }
        last.seq = seq;
      } else last = { topic, seq, author, minute, root:row.id };
    }
    if (page.length < 200) break;
  }
}, (app) => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.removeIndex("message_gallery");
  messages.fields.removeByName("galleryRoot");
  app.save(messages);
  const media = app.findCollectionByNameOrId("media");
  for (const name of ["width","height","duration"]) media.fields.removeByName(name);
  app.save(media);
});
