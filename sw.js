// When app.js or style.css changes, raise the version here and in index.html.
// Fresh files when online, saved copies when offline.
const CACHE = 'my-home-v2';
const FILES = ['./', 'style.css?v=2', 'app.js?v=2', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))); });
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('my-home-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const r = await fetch(e.request, { cache: 'no-cache', signal: AbortSignal.timeout(4000) });
      if (r.ok) await cache.put(e.request, r.clone());
      return r;
    } catch { // Exact match only: ?v= must never fall back to an older script, which would drop newer data.
      return await cache.match(e.request) || (e.request.mode === 'navigate' && await cache.match('./')) || Response.error();
    }
  })());
});
