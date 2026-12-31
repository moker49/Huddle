migrate(app => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.fields.add(new NumberField({name:"pinSequence",onlyInt:true}));
  messages.addIndex("message_pins",false,"topic,pinSequence","pinSequence > 0");
  app.save(messages);
  // Existing pins precede any new pin events.
  app.db().newQuery(`UPDATE messages SET pinSequence=1 WHERE deleted='' AND
    (topic,id) IN (SELECT id,pinnedMessage FROM huddles WHERE pinnedMessage!='')`).execute();
},app => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.removeIndex("message_pins");
  messages.fields.removeByName("pinSequence");
  app.save(messages);
});
