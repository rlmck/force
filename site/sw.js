// Offline app shell: network first with a short timeout, falling back to the cache.
const VERSION = 'force-1.18.0-1';
const SHELL = [
  './', './index.html', './styles.css', './manifest.webmanifest',
  './js/app.js', './js/core.js', './js/sim.js', './js/source.js', './js/store.js', './js/audio.js', './js/ui.js',
  './js/screens/train.js', './js/screens/warmup.js', './js/screens/pull.js', './js/screens/cf.js', './js/screens/rehab.js', './js/screens/strength.js', './js/screens/history.js', './js/screens/settings.js',
  './game/', './game/index.html', './game/game.css', './game/game.js', './game/rules.js', './game/draw.js', './game/sfx.js', './game/scenery.js', './game/climber.js', './game/world3d.js', './game/rig3d.js', './game/rock.js', './game/portland3d.js', './game/crags.js', './game/portland/meta.json', './game/portland/height.png', './game/portland/colour.jpg', './game/portland/patch-blacknor.png', './game/portland/patch-blacknor.jpg', './game/portland/patch-blacknor-beach.png', './game/portland/patch-blacknor-beach.jpg', './game/portland/patch-battleship.png', './game/portland/patch-battleship.jpg', './game/portland/patch-wallsend.png', './game/portland/patch-wallsend.jpg', './game/portland/patch-coastguard.png', './game/portland/patch-coastguard.jpg', './game/portland/patch-cheyne.png', './game/portland/patch-cheyne.jpg', './game/portland/patch-cuttings.png', './game/portland/patch-cuttings.jpg', './game/portland/t/E367_N068.png', './game/portland/t/E367_N068.jpg', './game/portland/t/E367_N069.png', './game/portland/t/E367_N069.jpg', './game/portland/t/E367_N070.png', './game/portland/t/E367_N070.jpg', './game/portland/t/E367_N071.png', './game/portland/t/E367_N071.jpg', './game/portland/t/E367_N073.png', './game/portland/t/E367_N073.jpg', './game/portland/t/E367_N074.png', './game/portland/t/E367_N074.jpg', './game/portland/t/E368_N068.png', './game/portland/t/E368_N068.jpg', './game/portland/t/E368_N069.png', './game/portland/t/E368_N069.jpg', './game/portland/t/E368_N070.png', './game/portland/t/E368_N070.jpg', './game/portland/t/E368_N071.png', './game/portland/t/E368_N071.jpg', './game/portland/t/E368_N072.png', './game/portland/t/E368_N072.jpg', './game/portland/t/E368_N073.png', './game/portland/t/E368_N073.jpg', './game/portland/t/E368_N074.png', './game/portland/t/E368_N074.jpg', './game/portland/t/E369_N069.png', './game/portland/t/E369_N069.jpg', './game/portland/t/E369_N070.png', './game/portland/t/E369_N070.jpg', './game/portland/t/E369_N071.png', './game/portland/t/E369_N071.jpg', './game/portland/t/E369_N072.png', './game/portland/t/E369_N072.jpg', './game/portland/t/E369_N073.png', './game/portland/t/E369_N073.jpg', './game/portland/t/E369_N074.png', './game/portland/t/E369_N074.jpg', './game/portland/t/E370_N071.png', './game/portland/t/E370_N071.jpg', './game/portland/t/E370_N072.png', './game/portland/t/E370_N072.jpg', './game/portland/t/E370_N073.png', './game/portland/t/E370_N073.jpg', './game/portland/t/E370_N074.png', './game/portland/t/E370_N074.jpg', './game/vendor/three.module.min.js', './game/vendor/three.core.min.js',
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
