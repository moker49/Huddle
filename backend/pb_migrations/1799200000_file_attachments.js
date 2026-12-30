migrate(app => {
  const media = app.findCollectionByNameOrId("media");
  media.fields.add(new TextField({ name: "displayName", max: 255 }));
  app.save(media);
}, app => {
  const media = app.findCollectionByNameOrId("media");
  media.fields.removeByName("displayName");
  app.save(media);
});
