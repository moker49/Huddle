self.addEventListener('push', event => {
  event.waitUntil(self.registration.showNotification('Huddle', {
    body: 'New messages.', icon: '/icon-192.png', tag: 'huddle-messages',
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) return existing.focus();
    return clients.openWindow('/');
  })());
});
