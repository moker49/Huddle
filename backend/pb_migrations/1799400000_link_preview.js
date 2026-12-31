migrate(app => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.fields.add(new BoolField({name:"linkPreview"}));
  app.save(messages);
}, app => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.fields.removeByName("linkPreview");
  app.save(messages);
});
