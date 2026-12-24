migrate((app) => {
  const huddles = app.findCollectionByNameOrId("huddles");
  huddles.fields.add(new TextField({ name: "titleHistory", max: 1000000 }));
  app.save(huddles);
}, (app) => {
  const huddles = app.findCollectionByNameOrId("huddles");
  huddles.fields.removeByName("titleHistory");
  app.save(huddles);
});
