migrate(app => {
  const messages = app.findCollectionByNameOrId("messages");
  messages.fields.add(new TextField({name:"previewId",hidden:true,max:160}));
  messages.addIndex("message_preview_id",false,"previewId","");
  app.save(messages);
  app.db().newQuery("ALTER TABLE link_preview_cache ADD COLUMN draft INTEGER NOT NULL DEFAULT 0").execute();
  app.db().newQuery("CREATE INDEX preview_drafts ON link_preview_cache(stamp,key) WHERE draft=1").execute();
  app.db().newQuery("CREATE INDEX preview_age ON link_preview_cache(stamp,key,bytes)").execute();

  // Old versions only saved a URL hash. Freeze a matching cached card if one
  // survives. Never fetch today's page and present it as the original.
  const keys = arrayOf(new DynamicModel({key:""}));
  app.db().newQuery("SELECT key FROM link_preview_cache").all(keys);
  const available = new Set(keys.map(row => row.key));
  let after = "";
  while (available.size) {
    const page = arrayOf(new DynamicModel({id:"",body:""}));
    app.db().newQuery("SELECT id,body FROM messages WHERE linkPreview=1 AND deleted='' AND id>{:after} ORDER BY id LIMIT 200")
      .bind({after}).all(page);
    if (!page.length) break;
    for (const row of page) {
      after = row.id;
      let url = row.body.match(/\b(?:https?:\/\/|www\.)[^\s<>"#]+/i)?.[0];
      if (!url) continue;
      url = url.replace(/[.,!?;:'”’…]+$/,"");
      if (/^www\./i.test(url)) url = "https://"+url;
      if (/^https?:\/\/[^/?]+$/i.test(url)) url += "/";
      const key = $security.sha256(url);
      if (available.has(key))
        app.db().newQuery("UPDATE messages SET previewId={:key} WHERE id={:id}").bind({key,id:row.id}).execute();
    }
  }
  app.db().newQuery("DELETE FROM link_preview_cache WHERE NOT EXISTS (SELECT 1 FROM messages WHERE previewId=link_preview_cache.key)").execute();
  app.db().newQuery("UPDATE messages SET linkPreview=0 WHERE linkPreview=1 AND previewId=''").execute();
}, app => {
  app.db().newQuery("DROP INDEX preview_age").execute();
  app.db().newQuery("DROP INDEX preview_drafts").execute();
  app.db().newQuery("ALTER TABLE link_preview_cache DROP COLUMN draft").execute();
  const messages = app.findCollectionByNameOrId("messages");
  messages.removeIndex("message_preview_id");
  messages.fields.removeByName("previewId");
  app.save(messages);
});
