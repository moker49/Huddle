migrate(app => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.fields.add(new TextField({name:"pollData",max:1000000}));
  messages.fields.add(new BoolField({name:"pollOpen"}));
  messages.addIndex("open_polls",false,"topic,pollOpen,seq","");
  app.save(messages);
}, app => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.removeIndex("open_polls");
  messages.fields.removeByName("pollOpen");
  messages.fields.removeByName("pollData");
  app.save(messages);
});
