migrate((app) => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.fields.add(new TextField({ name: "clientRequestId", max: 64 }));
  messages.indexes.push("CREATE UNIQUE INDEX message_client_request ON messages(author, clientRequestId) WHERE clientRequestId != ''");
  app.save(messages);
}, (app) => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.indexes = messages.indexes.filter((index) => !index.includes("message_client_request"));
  messages.fields.removeByName("clientRequestId");
  app.save(messages);
});
