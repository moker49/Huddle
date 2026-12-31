// Keys are scoped to the authenticated sender. Only the sender's draft request
// can supply content, and only the server fetches the page.
function validKey(key, owner) {
  return typeof key === "string" && key.startsWith(owner+":") && /^[a-f0-9-]{36}$/.test(key.slice(owner.length+1));
}

function read(tx,key) {
  const hit = new DynamicModel({payload:""});
  tx.db().newQuery("SELECT COALESCE((SELECT payload FROM link_preview_cache WHERE key={:key}),'') AS payload")
    .bind({key}).one(hit);
  return hit.payload ? JSON.parse(hit.payload) : null;
}

function bind(tx,row,key,owner) {
  if (!validKey(key,owner) || tx.findRecordsByFilter("messages","previewId={:key}","",1,0,{key}).length) return;
  // Only inspect metadata here. A send should never read back the image.
  const state = new DynamicModel({bytes:0});
  tx.db().newQuery("SELECT COALESCE((SELECT bytes FROM link_preview_cache WHERE key={:key}),-1) AS bytes")
    .bind({key}).one(state);
  if (state.bytes === 0) return;
  row.set("previewId",key);
  row.set("linkPreview",state.bytes > 0);
  tx.save(row);
  if (state.bytes > 0) tx.db().newQuery("UPDATE link_preview_cache SET draft=0,stamp={:stamp} WHERE key={:key}")
    .bind({stamp:row.getString("stamp"),key}).execute();
}

function detach(tx,row) {
  const key = row.getString("previewId");
  if (!key) return;
  row.set("previewId","");
  row.set("linkPreview",false);
  // Legacy cards can still be referenced by another message.
  tx.db().newQuery("DELETE FROM link_preview_cache WHERE key={:key} AND NOT EXISTS (SELECT 1 FROM messages WHERE previewId={:key} AND id!={:id})")
    .bind({key,id:row.id}).execute();
}

function notify(tx,topic) {
  for (const member of tx.findRecordsByFilter("memberships","topic={:topic} && status='active'","",0,0,{topic})) {
    member.set("revision",member.getInt("revision")+1);
    tx.save(member);
  }
}

function save(tx,key,url,preview) {
  const storage = require(__hooks + "/mediaCleanup.js");
  const row = tx.findRecordsByFilter("messages","previewId={:key}","",1,0,{key})[0];
  if (row?.getBool("linkPreview")) return true;
  const payload = preview ? JSON.stringify({url,preview}) : "";
  const bytes = toBytes(payload).length;
  if (!row && storage.usage(tx)+bytes > storage.limit) return false;
  const stamp = row?.getString("stamp") || new Date().toISOString();
  tx.db().newQuery("INSERT OR IGNORE INTO link_preview_cache(key,stamp,bytes,payload,draft) VALUES ({:key},{:stamp},{:bytes},{:payload},{:draft})")
    .bind({key,stamp,bytes,payload,draft:row ? 0 : 1}).execute();
  if (row) {
    // Send won the race. Publish the finished card via the normal chat refresh.
    if (preview) row.set("linkPreview",true);
    else detach(tx,row);
    tx.save(row);
    if (preview) storage.enforce(tx,key);
    notify(tx,row.getString("topic"));
  } else {
    tx.db().newQuery("DELETE FROM link_preview_cache WHERE key IN (SELECT key FROM link_preview_cache WHERE draft=1 ORDER BY stamp DESC,key DESC LIMIT -1 OFFSET 128)").execute();
  }
  return true;
}
module.exports = {validKey,read,bind,detach,save};
