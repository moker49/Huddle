self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let payload;
    try { payload = event.data?.json(); } catch { /* Ignore malformed payloads. */ }
    if (Number.isSafeInteger(payload?.unreadCount) && payload.unreadCount >= 0 && self.navigator?.setAppBadge) {
      try { await self.navigator.setAppBadge(payload.unreadCount); } catch { /* Badging is optional. */ }
    }
    const id = typeof payload?.topicId === 'string' && /^[a-z0-9]+$/.test(payload.topicId) ? payload.topicId : '';
    const target = payload?.participation === true ? id + '/participation' : id;
    const path = id ? `/topics/${target}` : '/';
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (id && windows.some(client => client.visibilityState === 'visible' && new URL(client.url).pathname === path)) return;
    await self.registration.showNotification(typeof payload?.title === 'string' ? payload.title : 'Huddle', {
      body: typeof payload?.body === 'string' ? payload.body : 'New messages.',
      icon: '/notification-transparent.png', tag: id ? `huddle-${target}` : 'huddle-messages', data: { path },
    });
  })());
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const path = /^\/topics\/[a-z0-9]+(?:\/participation)?$/.test(event.notification.data?.path || '') ? event.notification.data.path : '/';
    const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) {
      const navigated = await existing.navigate(path);
      return (navigated || existing).focus();
    }
    return clients.openWindow(path);
  })());
});
