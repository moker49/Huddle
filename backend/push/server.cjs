const http = require('node:http');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const webpush = require('web-push');

// Windows runs PocketBase independently and must reuse the migrated signing keys.
const nativeData = process.env.HUDDLE_NATIVE_DATA;
if (!nativeData) fs.mkdirSync('/pb_data', { recursive: true });
const keyPath = require('node:path').join(nativeData || '/pb_data', 'push-vapid.json');
if (!fs.existsSync(keyPath)) {
  if (nativeData) throw Error('Missing migrated push-vapid.json');
  fs.writeFileSync(keyPath, JSON.stringify(webpush.generateVAPIDKeys()), { mode: 0o600, flag: 'wx' });
}
const keys = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
webpush.setVapidDetails('mailto:admin@localhost', keys.publicKey, keys.privateKey);
const hosts = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/i;
function valid(subscription) {
  try {
    const url = new URL(subscription.endpoint);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && hosts.test(url.hostname);
  } catch { return false; }
}
const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/key') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ publicKey: keys.publicKey }));
  }
  if (req.method !== 'POST' || req.url !== '/send') { res.writeHead(404); return res.end(); }
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > 1024 * 1024) req.destroy(); });
  req.on('end', () => {
    let notifications;
    try { notifications = JSON.parse(body).notifications; } catch { res.writeHead(400); return res.end(); }
    if (!Array.isArray(notifications) || notifications.length > 1000) { res.writeHead(400); return res.end(); }
    res.writeHead(202); res.end();
    for (const { subscription, payload } of notifications) {
      if (!valid(subscription) || !payload || typeof payload.topicId !== 'string' || typeof payload.title !== 'string' || typeof payload.body !== 'string') continue;
      webpush.sendNotification(subscription, JSON.stringify(payload), { TTL: 60, timeout: 10000 })
        .catch(error => console.error('Push delivery failed:', error.statusCode || 'network error'));
    }
  });
});
server.listen(8092, '127.0.0.1', () => {
  if (nativeData) return;
  const pb = spawn('/app/pocketbase', ['serve', '--http=0.0.0.0:8090', '--dir=/pb_data', '--hooksDir=/app/pb_hooks', '--migrationsDir=/app/pb_migrations', '--dev=false'], { stdio: 'inherit' });
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => pb.kill(signal));
  pb.on('error', error => { console.error('PocketBase failed to start:', error.message); process.exit(1); });
  pb.on('exit', (code, signal) => { server.close(); process.exit(code ?? (signal ? 1 : 0)); });
});
