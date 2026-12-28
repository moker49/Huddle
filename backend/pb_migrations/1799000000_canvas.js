migrate(app => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.fields.add(new TextField({ name: "canvasData", max: 100000 }));
  messages.fields.add(new TextField({ name: "canvasLease", hidden: true, max: 1024 }));
  messages.fields.add(new NumberField({ name: "canvasRevision", onlyInt: true }));
  app.save(messages);
}, app => {
  const messages = app.findCollectionByNameOrId("messages");
  for (const name of ["canvasData", "canvasLease", "canvasRevision"]) messages.fields.removeByName(name);
  app.save(messages);
});
