/* One Node POS service worker.
   Keeps the app's own files on the device so it opens instantly and still opens with
   poor internet. Shop data (/api/...) is never cached: bills always come from the server. */
const VERSION = "onenode-app-v2";
const SHELL = ["/app", "/ui.css", "/pos.css", "/vendor/qrcode.js", "/onenode-logo.png", "/icon-192.png", "/icon-512.png", "/manifest.webmanifest"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // live data only
  // The app pages: try the network first (so updates arrive), fall back to the saved copy.
  if (e.request.mode === "navigate" && (url.pathname === "/app" || url.pathname === "/kitchen")) {
    e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(VERSION).then((x) => x.put("/app", c)); return r; })
      .catch(() => caches.match("/app")));
    return;
  }
  // Styles, icons, the QR library: saved copy first, refreshed in the background.
  if (SHELL.includes(url.pathname)) {
    e.respondWith(caches.match(url.pathname).then((hit) => {
      const net = fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(VERSION).then((x) => x.put(url.pathname, c)); } return r; }).catch(() => hit);
      return hit || net;
    }));
  }
});
