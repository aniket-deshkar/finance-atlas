self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", event => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {notification: {body: event.data ? event.data.text() : ""}};
  }
  const notification = payload.notification || {};
  const title = notification.title || "Finance Atlas reminder";
  const targetUrl = typeof payload.data?.url === "string" && payload.data.url.startsWith("/") ? payload.data.url : "/#/daily-hub";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: notification.body || "Open Atlas Brief to review upcoming payments and reminders.",
      icon: "/favicon.ico",
      badge: "/favicon.ico",
      tag: notification.tag || "finance-atlas-reminder",
      data: {url: targetUrl},
    })
  );
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const targetUrl = typeof event.notification.data?.url === "string" && event.notification.data.url.startsWith("/")
    ? event.notification.data.url
    : "/#/daily-hub";
  event.waitUntil((async () => {
    const windowClients = await self.clients.matchAll({type: "window", includeUncontrolled: true});
    for (const client of windowClients) {
      if ("focus" in client) {
        await client.focus();
        if ("navigate" in client) await client.navigate(targetUrl).catch(() => {});
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(targetUrl);
  })());
});
