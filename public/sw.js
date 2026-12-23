// Primero la red; la copia guardada solo se usa sin conexión.
const C = 'neon-rush-1';
const FILES = ['/', '/style.css', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/vendor/three.js', '/fonts/saira.woff2', '/fonts/tilt-neon.woff2',
  ...['main', 'sim', 'world', 'audio', 'clip', 'store'].map((f) => `/js/${f}.js`)];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(C).then((c) => c.addAll(FILES))); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== C).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  const key = e.request.mode === 'navigate' ? '/' : e.request;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok && !(e.request.mode === 'navigate' && u.pathname !== '/')) { const c = r.clone(); e.waitUntil(caches.open(C).then((x) => x.put(key, c))); }
    return r;
  }).catch(async () => (await caches.match(key)) || Response.error()));
});
