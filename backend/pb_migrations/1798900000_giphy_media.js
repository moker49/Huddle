migrate((app) => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.fields.add(new TextField({ name: "giphyMedia", max: 150000 }));
  app.save(messages);
}, (app) => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.fields.removeByName("giphyMedia");
  app.save(messages);
});
