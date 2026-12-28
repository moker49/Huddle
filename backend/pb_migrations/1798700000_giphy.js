migrate((app) => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.fields.add(new TextField({ name: "giphyIds", max: 2048 }));
  app.save(messages);
}, (app) => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.fields.removeByName("giphyIds");
  app.save(messages);
});
