migrate((app) => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.fields.add(new TextField({ name: "linkedTopics", max: 4096 }));
  app.save(messages);
}, (app) => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.fields.removeByName("linkedTopics");
  app.save(messages);
});
