const CACHE = 'nexora-demo-v027c';
const files = [
  './index.html',
  './theme.css',
  './theme.js',
  './release-012.html',
  './fsa-discovery.js',
  './manifest.webmanifest',
  './icon.svg',
  './data/fsa-506.json',
  './data/fsa-507.json',
  './data/fsa-508.json',
  './data/fsa-533.json',
  './data/osm-london-websites.json',
  './trends/',
  './trends/index.html',
  './trends/style.css',
  './trends/shared.js',
  './trends/trends.js',
  './trends/age-data.json',
  './custom-search/',
  './custom-search/index.html',
  './custom-search/style.css',
  './custom-search/search.js',
  './custom-search/locations.js',
  './custom-search/map-neighborhoods.js',
  './custom-search/regions.tsv',
  './custom-search/included-locations.json',
  './custom-search/places.js',
  './custom-search/cities.json.gz',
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
    }).catch(async () => (await caches.match(request, { ignoreSearch: true })) || caches.match('./index.html')));
    return;
  }

  event.respondWith(fetch(request).catch(() => caches.match(request)));
});
