module.exports = (app, limit) => {
  const cutoff = new Date(Date.now() - 86400000).toISOString();
  app.runInTransaction((tx) => {
    const abandoned = tx.findRecordsByFilter("media", "message='' && stamp < {:cutoff}", "stamp", 500, 0, {cutoff});
    for (const row of abandoned) tx.delete(row);
    const total = new DynamicModel({ bytes: 0 });
    tx.db().newQuery("SELECT COALESCE(SUM(bytes),0) AS bytes FROM media WHERE message != ''").one(total);
    let bytes = total.bytes;
    if (bytes <= limit) return;
    const changed = new Set();
    for (const row of tx.findRecordsByFilter("media", "bytes>0 && message!=''", "stamp,id", 500, 0)) {
      if (bytes <= limit) break;
      bytes -= row.getInt("bytes");
      changed.add(row.getString("topic"));
      row.set("original", "");
      row.set("preview", "");
      row.set("bytes", 0);
      tx.save(row);
    }
    for (const topic of changed) {
      for (const member of tx.findRecordsByFilter("memberships", "topic={:topic} && status='active'", "", 0, 0, {topic})) {
        member.set("revision", member.getInt("revision") + 1);
        tx.save(member);
      }
    }
  });
};
