// All sizes are logical payload bytes. Message text and chat history never expire.
const limit = 100 * 1000 * 1000 * 1000;
function usage(tx) {
  const total = new DynamicModel({bytes:0});
  tx.db().newQuery(`SELECT
    COALESCE((SELECT sum(bytes) FROM media WHERE bytes>0),0) +
    COALESCE((SELECT sum(assetBytes) FROM messages WHERE assetBytes>0),0) +
    COALESCE((SELECT sum(bytes) FROM link_preview_cache),0) AS bytes`).one(total);
  return total.bytes;
}

function setAsset(row) {
  const data = row.getString("canvasData") + row.getString("giphyIds") + row.getString("giphyMedia");
  row.set("assetBytes",toBytes(data).length);
  row.set("assetStamp",data ? new Date().toISOString() : "");
  row.set("expiredAsset","");
}

function prune(tx) {
  const cutoff = new Date(Date.now()-86400000).toISOString();
  tx.db().newQuery("DELETE FROM link_preview_cache WHERE draft=1 AND stamp < {:cutoff}").bind({cutoff}).execute();
  for (const row of tx.findRecordsByFilter("media","message='' && stamp < {:cutoff}","stamp",500,0,{cutoff}))
    tx.delete(row);
}

// Files bound to a canvas are reclaimed with the composition. Keep the original
// message/photo independent, but don't evict its photo while a canvas needs it.
function oldest(tx, keep) {
  const rows = arrayOf(new DynamicModel({kind:"",id:"",stamp:"",bytes:0}));
  tx.db().newQuery(`
    SELECT 'preview' AS kind, key AS id, stamp, bytes FROM link_preview_cache WHERE bytes>0 AND key!={:keep}
    UNION ALL
    SELECT 'asset',id,assetStamp,assetBytes FROM messages
      WHERE assetBytes>0 AND id!={:keep} AND COALESCE(json_extract(NULLIF(canvasLease,''),'$.until'),0)<={:now}
    UNION ALL
    SELECT 'media',f.id,f.stamp,f.bytes FROM media f
      WHERE f.bytes>0 AND f.id!={:keep} AND f.message!={:keep}
        AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.id=CASE
          WHEN f.message LIKE 'canvas:%' THEN substr(f.message,8)
          WHEN f.message LIKE 'remix:%' THEN substr(f.message,7)
          ELSE f.message END AND (m.canvasData!='' OR COALESCE(json_extract(NULLIF(m.canvasLease,''),'$.until'),0)>{:now}))
    ORDER BY stamp,id LIMIT 128`).bind({keep,now:Date.now()}).all(rows);
  return rows;
}

function enforce(tx, keep = "-") {
  let excess = usage(tx) - limit;
  if (excess <= 0) return;
  if (keep !== "-") {
    prune(tx);
    excess = usage(tx) - limit;
  }
  const changed = new Set();
  while (excess > 0) {
    const candidates = oldest(tx,keep);
    if (!candidates.length) throw new BadRequestError("Not enough storage available. Try again later.");
    for (const item of candidates) {
      if (excess <= 0) break;
      excess -= item.bytes;
      if (item.kind === "preview") {
        for (const row of tx.findRecordsByFilter("messages","previewId={:key}","",0,0,{key:item.id})) {
          changed.add(row.getString("topic"));
          row.set("previewId","");
          row.set("linkPreview",false);
          tx.save(row);
        }
        tx.db().newQuery("DELETE FROM link_preview_cache WHERE key={:key}").bind({key:item.id}).execute();
        continue;
      }
      if (item.kind === "asset") {
        const row = tx.findRecordById("messages",item.id);
        const canvas = !!row.getString("canvasData");
        if (canvas) {
          for (const file of tx.findRecordsByFilter("media","message={:layers} || message={:preview}","",0,0,
            {layers:"canvas:"+item.id,preview:"remix:"+item.id})) {
            excess -= file.getInt("bytes");
            tx.delete(file);
          }
          row.set("canvasLease","");
          row.set("canvasRevision",row.getInt("canvasRevision")+1);
          row.set("canvasData","");
        }
        row.set("giphyIds","");
        row.set("giphyMedia","");
        setAsset(row);
        row.set("expiredAsset",canvas ? "Canvas" : "GIF");
        tx.save(row);
        changed.add(row.getString("topic"));
        // The underlying photo may now be the oldest eligible item.
        if (canvas) break;
      } else {
        const file = tx.findRecordById("media",item.id);
        const message = file.getString("message");
        if (!message || message.includes(":")) tx.delete(file);
        else {
          for (const field of ["original","preview","detail","instant","strokes"]) file.set(field,"");
          file.set("bytes",0);
          tx.save(file);
          changed.add(file.getString("topic"));
        }
      }
    }
  }
  for (const topic of changed) {
    for (const member of tx.findRecordsByFilter("memberships","topic={:topic} && status='active'","",0,0,{topic})) {
      member.set("revision",member.getInt("revision")+1);
      tx.save(member);
    }
  }
}

module.exports = {limit, usage, setAsset, prune, enforce};
