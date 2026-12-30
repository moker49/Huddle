migrate(app => {
  const media = app.findCollectionByNameOrId("media");
  media.fields.add(new FileField({ name: "strokes", protected: true, maxSelect: 1, maxSize: 2 * 1048576 }));
  app.save(media);
}, app => {
  const media = app.findCollectionByNameOrId("media");
  media.fields.removeByName("strokes");
  app.save(media);
});
