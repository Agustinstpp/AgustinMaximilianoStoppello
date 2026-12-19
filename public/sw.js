// Service Worker v3.7.0 for agustinst.code PWA + 24/7 Web Push Notifications (Android & iOS)

self.addEventListener('install', () => {
  // Wait for user confirmation ("Actualizar" button in Admin OS) when an active SW already controls the page
  if (!self.registration.active) {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Clear any stale Cache Storage entries so Android/iOS PWA always loads fresh assets
      if ('caches' in self) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'agustinst.code',
    body: 'Tenés una nueva actualización.',
    url: '/admin.html',
    tag: `agustinst-${Date.now()}`,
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
      vibrate: [200, 100, 200],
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
