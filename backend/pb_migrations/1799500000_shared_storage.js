migrate(app => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.fields.add(new NumberField({ name:"assetBytes", onlyInt:true, hidden:true }));
  messages.fields.add(new TextField({ name:"assetStamp", hidden:true }));
  messages.fields.add(new TextField({ name:"expiredAsset", hidden:true }));
  messages.addIndex("message_asset_age", false, "assetStamp,id,assetBytes", "assetBytes > 0");
  app.save(messages);
  const media = app.findCollectionByNameOrId("media");
  media.addIndex("media_usage", false, "stamp,id,bytes", "bytes > 0");
  app.save(media);
  // Existing canvases have no save timestamp of their own. Prefer their last preview.
  app.db().newQuery(`UPDATE messages SET giphyIds='',giphyMedia='' WHERE deleted!='' AND giphyIds!=''`).execute();
  app.db().newQuery(`UPDATE messages SET
    assetBytes=length(CAST(canvasData || giphyIds || giphyMedia AS BLOB)),
    assetStamp=COALESCE((SELECT stamp FROM media WHERE message='remix:' || messages.id LIMIT 1),stamp)
    WHERE canvasData!='' OR giphyIds!=''`).execute();
  app.db().newQuery(`CREATE TABLE link_preview_cache (
    key TEXT PRIMARY KEY, stamp TEXT NOT NULL, bytes INTEGER NOT NULL, payload TEXT NOT NULL
  )`).execute();
}, app => {
  app.db().newQuery("DROP TABLE link_preview_cache").execute();
  const messages = app.findCollectionByNameOrId("messages");
  messages.removeIndex("message_asset_age");
  for (const name of ["assetBytes","assetStamp","expiredAsset"]) messages.fields.removeByName(name);
  app.save(messages);
  const media = app.findCollectionByNameOrId("media");
  media.removeIndex("media_usage");
  app.save(media);
});
