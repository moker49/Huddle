migrate((app) => {
  const usage = app.findCollectionByNameOrId("reaction_usage");
  usage.fields.add(new TextField({ name: "recentUses", max: 1000000 }));
  app.save(usage);
}, (app) => {
  const usage = app.findCollectionByNameOrId("reaction_usage");
  usage.fields.removeByName("recentUses");
  app.save(usage);
});
