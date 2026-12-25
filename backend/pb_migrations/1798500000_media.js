migrate((app) => {
  const media = new Collection({
    name: "media", type: "base",
    fields: [
      ...["topic", "owner", "message", "stamp", "kind"].map(name => ({ name, type: "text" })),
      { name: "bytes", type: "number" },
      { name: "original", type: "file", protected: true, maxSize: 250 * 1024 * 1024 },
      { name: "preview", type: "file", protected: true, maxSize: 512 * 1024, mimeTypes: ["image/jpeg"] },
    ],
    indexes: ["CREATE INDEX media_message ON media(message)", "CREATE INDEX media_age ON media(stamp,id)"],
    viewRule: '@request.auth.id != "" && message != "" && @collection.memberships.topic ?= topic && @collection.memberships.person ?= @request.auth.principal && @collection.memberships.status ?= "active"',
  });
  app.save(media);
}, (app) => app.delete(app.findCollectionByNameOrId("media")));
