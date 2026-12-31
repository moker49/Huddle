routerAdd("POST", "/api/link-preview", e => {
  const url = e.requestInfo().body.url;
  if (typeof url !== "string" || url.length > 2048) throw new BadRequestError("Invalid link.");
  const key = $security.sha256(url);
  const cutoff = new Date(Date.now()-86400000).toISOString();
  const hit = new DynamicModel({payload:""});
  e.app.db().newQuery("SELECT COALESCE((SELECT payload FROM link_preview_cache WHERE key={:key} AND stamp>={:cutoff}),'') AS payload")
    .bind({key,cutoff}).one(hit);
  if (hit.payload) return e.json(200,JSON.parse(hit.payload));

  // Never hold a database write transaction while waiting for the site.
  const response = $http.send({
    url: "http://127.0.0.1:8092/preview", method: "POST", timeout: 8,
    headers: {"Content-Type":"application/json"},
    body: JSON.stringify({url, user:e.auth.id}),
  });
  const result = response.json;
  if (result.preview) {
    const payload = JSON.stringify(result);
    const bytes = toBytes(payload).length;
    const storage = require(__hooks + "/mediaCleanup.js");
    e.app.runInTransaction(tx => {
      tx.db().newQuery("DELETE FROM link_preview_cache WHERE stamp < {:cutoff}").bind({cutoff}).execute();
      // Speculative previews can use free space, never displace a user's uploads.
      if (storage.usage(tx) + bytes > storage.limit) return;
      tx.db().newQuery("INSERT OR IGNORE INTO link_preview_cache(key,stamp,bytes,payload) VALUES ({:key},{:stamp},{:bytes},{:payload})")
        .bind({key,stamp:new Date().toISOString(),bytes,payload}).execute();
      tx.db().newQuery("DELETE FROM link_preview_cache WHERE key IN (SELECT key FROM link_preview_cache ORDER BY stamp DESC,key DESC LIMIT -1 OFFSET 128)").execute();
    });
  }
  return e.json(200,result);
}, $apis.requireAuth("users"));
