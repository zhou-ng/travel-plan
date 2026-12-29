const CACHE_NAME = 'travel-plan-shell-v51-roads-default-off';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './refinements.css',
  './controls.css',
  './controls.js',
  './app.js',
  './expenses.css',
  './expenses.js',
  './spending.js',
  './map-data.js',
  './map-layer.js',
  './rental-data.js',
  './rental-map.js',
  './attractions-map.js',
  './nearby-sights.js',
  './place-search.js',
  './place-editor.js',
  './place-editor.css',
  './collaboration.js',
  './itinerary.js',
  './merge.js',
  './install.js',
  './manifest.webmanifest',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  './driving.js',
  './route-map.js',
  './place-directory.js',
  './cities.js',
  './weather.js',
  './section-order.js',
  './vendor/leaflet/leaflet.css',
  './vendor/leaflet/leaflet.js',
  './vendor/leaflet/images/layers.png',
  './vendor/leaflet/images/layers-2x.png',
  './vendor/leaflet/images/marker-icon.png',
  './vendor/leaflet/images/marker-icon-2x.png',
  './vendor/leaflet/images/marker-shadow.png'
];

self.addEventListener('install', event => {
  const requests = SHELL.map(url => new Request(url, { cache: 'reload' }));
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(requests)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([
    caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('travel-plan-shell-') && key !== CACHE_NAME).map(key => caches.delete(key)))),
    self.clients.claim()
  ]));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.includes('/.netlify/')) return;
  // Cache only the complete shell installed above, never URLs with trip data.
  const key = request.mode === 'navigate' ? './index.html' : SHELL.find(path => new URL(path, self.location.href).pathname === url.pathname);
  if (!key) return;
  event.respondWith((async () => {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 6500);
    try {
      const response = await fetch(request, {cache:'no-cache',signal:abort.signal});
      if (response.ok || response.status < 500) return response;
    } catch {
      // The user can be offline even when the browser still reports a connection.
    } finally {
      clearTimeout(timeout);
    }
    const cache = await caches.open(CACHE_NAME);
    return (await cache.match(key)) || Response.error();
  })());
});
