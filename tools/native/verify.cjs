const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const data = process.argv[2];
const keys = JSON.parse(fs.readFileSync(path.join(data, 'push-vapid.json'), 'utf8'));
if (!keys.publicKey || !keys.privateKey) throw Error('Missing notification signing keys');
require('./push/node_modules/web-push').setVapidDetails('mailto:admin@localhost', keys.publicKey, keys.privateKey);
const db = new DatabaseSync(path.join(data, 'data.db'), { readOnly: true });
try {
  if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw Error('SQLite check failed');
  for (const table of ['users', 'huddles', 'messages', 'push_subscriptions', 'media']) {
    console.log(table, db.prepare('SELECT COUNT(*) AS n FROM ' + table).get().n);
  }
  const collection = db.prepare("SELECT id FROM _collections WHERE name='media'").get().id;
  for (const row of db.prepare('SELECT id, original, preview, bytes FROM media WHERE bytes > 0').iterate()) {
    const files = [row.original, row.preview].filter(Boolean);
    const bytes = files.reduce((sum, file) => sum + fs.statSync(path.join(data, 'storage', collection, row.id, file)).size, 0);
    if (bytes !== row.bytes) throw Error('Incomplete media copy for ' + row.id);
  }
} finally { db.close(); }
