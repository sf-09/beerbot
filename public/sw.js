// On Tap service worker — caches the app shell + fonts/icons for offline use.
const CACHE = 'ontap-v2';
const SHELL = [
  './', './index.html', './support.js', './beer-bg.js', './drinks-db.js',
  './manifest.json', './icon-192.png', './icon-512.png', './apple-touch-icon.png',
  'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=Monoton&display=swap',
  'https://unpkg.com/@phosphor-icons/web@2.1.1/src/regular/style.css'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL).catch(() => {})).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;                 // never touch Discord POSTs
  let url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.hostname.indexOf('discord') !== -1 || url.pathname.indexOf('/discord') !== -1) return;
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      try {
        const cacheable = res && res.ok &&
          (url.origin === self.location.origin || /fonts\.g|unpkg|cdnjs|jsdelivr/.test(url.hostname));
        if (cacheable) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      } catch (err) {}
      return res;
    }).catch(() => caches.match('./index.html')))
  );
});
