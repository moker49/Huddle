routerAdd("POST", "/api/link-preview", e => {
  const {url,key} = e.requestInfo().body;
  const snapshots = require(__hooks + "/linkSnapshots.js");
  if (!snapshots.validKey(key,e.auth.getString("principal")) || typeof url !== "string" || url.length > 2048)
    throw new BadRequestError("Invalid link.");
  const prior = snapshots.read(e.app,key);
  if (prior) return e.json(200,prior);
  let preview = null;
  try {
    const response = $http.send({
      url:"http://127.0.0.1:8092/preview",method:"POST",timeout:12,
      headers:{"Content-Type":"application/json"},body:JSON.stringify({url,user:e.auth.id}),
    });
    preview = response.json.preview || null;
  } catch { /* Keep the clickable URL when the preview service is unavailable. */ }
  e.app.runInTransaction(tx => {
    if (!snapshots.save(tx,key,url,preview)) preview = null;
  });
  return e.json(200,{url,preview});
}, $apis.requireAuth("users"));
