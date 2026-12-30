// Offline app shell: network first with a short timeout, falling back to the cache.
const VERSION = 'force-1.25.2-1';
const SHELL = [
  './', './index.html', './styles.css', './manifest.webmanifest',
  './js/app.js', './js/core.js', './js/sim.js', './js/source.js', './js/store.js', './js/audio.js', './js/ui.js',
  './js/screens/train.js', './js/screens/warmup.js', './js/screens/pull.js', './js/screens/cf.js', './js/screens/arc.js', './js/screens/arc-flight.js', './js/screens/arc-analysis.js',
  './js/flight/places.js', './js/flight/birds.js', './js/flight/scene.js', './js/flight/sound.js',
  './js/screens/rehab.js', './js/screens/strength.js', './js/screens/history.js', './js/screens/settings.js',
  './fonts/BarlowCondensed-SemiBold.ttf', './fonts/BarlowCondensed-Bold.ttf',
  './icons/icon-192.png', './icons/icon-512.png', './icons/maskable-512.png',
];
self.addEventListener('install', (e) => {
  // cache: 'reload' bypasses the browser HTTP cache so a new version never precaches stale files
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Network first (2.5 s timeout) so deploys show up immediately; cache when offline or slow.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const network = fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    });
    const timeout = new Promise((resolve) => setTimeout(resolve, 2500));
    try {
      const res = await Promise.race([network, timeout]);
      if (res) return res;
    } catch {}
    const cached = await cache.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' ? await cache.match('./index.html') : null);
    return cached || network;
  })());
});
