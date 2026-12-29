// On Tap service worker.
// Online: always fetch the newest files, and keep a copy. Offline: use the copy.
// There is no version number to bump when the site changes.
const CACHE = 'ontap';
const FILES = [
  './', './index.html', './support.js', './beer-bg.js', './drinks-db.js', './manifest.json',
  './favicon-32.png', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png',
  './vendor/react.production.min.js', './vendor/react-dom.production.min.js', './vendor/fonts.css',
  './vendor/Phosphor.woff2', './vendor/monoton-latin-400-normal.woff2',
  './vendor/space-grotesk-latin-400-normal.woff2', './vendor/space-grotesk-latin-500-normal.woff2',
  './vendor/space-grotesk-latin-600-normal.woff2', './vendor/space-grotesk-latin-700-normal.woff2'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return; // Discord goes straight out
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
    let store;
    const fresh = fetch(req, { cache: 'no-cache' }).then((res) => { if (res.ok) store = cache.put(req, res.clone()); return res; });
    e.waitUntil(fresh.then(() => store).catch(() => {})); // keep saving even if the saved copy was used
    if (!saved) return fresh;
    // on a weak signal, stop waiting after 3 seconds and use the saved copy
    const slow = new Promise((r) => setTimeout(() => r(saved), 3000));
    return Promise.race([fresh.catch(() => saved), slow]);
  })());
});
