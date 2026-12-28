// Service Worker dedicado ao PWA do Painel Admin (/MfcgzQhVNZkBWLL)
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let payload = {
    title: "Venda aprovada!",
    body: "Você recebeu um novo pagamento Pix.",
    url: "/MfcgzQhVNZkBWLL",
    tag: `ma-pix-${Date.now()}`,
  };
  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/admin-icon-192.png",
      badge: "/admin-icon-192.png",
      tag: payload.tag,
      renotify: true,
      data: { url: payload.url || "/MfcgzQhVNZkBWLL" },
      requireInteraction: false,
      vibrate: [150, 80, 150],
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/MfcgzQhVNZkBWLL";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes("/MfcgzQhVNZkBWLL") && "focus" in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
