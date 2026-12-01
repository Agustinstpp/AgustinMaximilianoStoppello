// Service Worker for agustinst.code Admin OS PWA + 24/7 Web Push Notifications (Android & iOS)

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'agustinst.code',
    body: 'Tenés una nueva actualización.',
    url: '/admin.html',
    tag: 'admin-os',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      payload.body = event.data.text();
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title || 'agustinst.code', {
      body: payload.body || 'Tenés una nueva notificación.',
      icon: '/imag/IMG_0259.PNG',
      badge: '/imag/IMG_0259.PNG',
      tag: payload.tag || `agustinst-${Date.now()}`,
      data: { url: payload.url || '/admin.html' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/admin.html';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes('/admin') && 'focus' in client) {
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
