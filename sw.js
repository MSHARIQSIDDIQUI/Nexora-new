const CACHE = 'nexora-demo-v023';
const files = [
  './index.html',
  './release-012.html',
  './fsa-discovery.js',
  './manifest.webmanifest',
  './icon.svg',
  './data/fsa-506.json',
  './data/fsa-507.json',
  './data/fsa-508.json',
  './data/fsa-533.json',
  './data/osm-london-websites.json',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll(files.map(file => new Request(file, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key.startsWith('nexora-demo-') && key !== CACHE)
      .map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request, { cache: 'reload' }).then(response => {
      if (!response.ok) throw new Error('Navigation unavailable');
      return response;
    }).catch(() => caches.match('./index.html')));
    return;
  }

  event.respondWith(fetch(request).catch(() => caches.match(request)));
});
