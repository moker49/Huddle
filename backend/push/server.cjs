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
const crypto = require('node:crypto');
const credentialsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS ||
  require('node:path').join(nativeData || '/pb_data', 'huddle-firebase-admin.json');
const account = fs.existsSync(credentialsPath) && JSON.parse(fs.readFileSync(credentialsPath, 'utf8'));
let oauth, renewAt = 0;
async function authorize() {
  const now = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const url = 'https://oauth2.googleapis.com/token';
  const jwt = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode({
    iss: account.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: url, iat: now, exp: now + 3600,
  });
  const signature = crypto.sign('RSA-SHA256', Buffer.from(jwt), account.private_key).toString('base64url');
  const response = await fetch(url, {
    method: 'POST', signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt + '.' + signature }),
  });
  if (!response.ok) throw Error('OAuth ' + response.status);
  return (await response.json()).access_token;
}

async function sendAndroid(device, payload) {
  if (!account) return;
  if (Date.now() >= renewAt) {
    renewAt = Date.now() + 3300000;
    oauth = authorize().catch(error => { renewAt = 0; throw error; });
  }
  // Only the installation and Huddle know the key. No plaintext preview goes to FCM.
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(device.secret, 'hex'), nonce);
  const preview = { ...payload, title: payload.title.slice(0, 160), body: payload.body.slice(0, 320) };
  const box = Buffer.concat([nonce, cipher.update(JSON.stringify(preview)), cipher.final(), cipher.getAuthTag()]).toString('base64');
  const response = await fetch('https://fcm.googleapis.com/v1/projects/' + account.project_id + '/messages:send', {
    method: 'POST', headers: { authorization: 'Bearer ' + await oauth, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({ message: { token: device.token, data: { box }, android: { priority: 'HIGH', ttl: '60s' } } }),
  });
  if (!response.ok) console.error('Android push failed:', response.status);
}

const { handlePreview } = require('./linkPreview.cjs');
const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/preview') return handlePreview(req, res);
  if (req.method === 'GET' && req.url === '/key') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ publicKey: keys.publicKey, android: !!account }));
  }
  if (req.method !== 'POST' || req.url !== '/send') { res.writeHead(404); return res.end(); }
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > 1024 * 1024) req.destroy(); });
  req.on('end', () => {
    let notifications;
    try { notifications = JSON.parse(body).notifications; } catch { res.writeHead(400); return res.end(); }
    if (!Array.isArray(notifications) || notifications.length > 1000) { res.writeHead(400); return res.end(); }
    res.writeHead(202); res.end();
    for (const { subscription, payload, device } of notifications) {
      if (device) {
        sendAndroid(device, payload).catch(() => console.error('Android push authorization or network failure'));
        continue;
      }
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
