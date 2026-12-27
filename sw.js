// Network-first: online users always get the latest deploy; the cache is only an offline fallback.
// Only same-origin GET requests are cached; Google APIs and sign-in always go to the network.
const CACHE = 'yoman-shell-v1';

self.addEventListener('install', event => {
    event.waitUntil(caches.open(CACHE).then(cache => cache.add(new Request('./', { cache: 'reload' }))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
            .then(() => self.clients.claim())
    );
});

// The page reports the same-origin assets it loaded before the worker took over, so the offline
// copy is complete without keeping a hand-written file list in sync.
self.addEventListener('message', event => {
    if (event.data?.type !== 'precache' || !Array.isArray(event.data.urls)) return;
    const urls = event.data.urls.filter(url => new URL(url).origin === self.location.origin);
    event.waitUntil(caches.open(CACHE).then(cache => Promise.all(urls.map(url => cache.match(url).then(hit => hit || cache.add(url).catch(() => {}))))));
});

self.addEventListener('fetch', event => {
    const { request } = event;
    if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
    event.respondWith(
        fetch(request, { cache: 'no-cache' })
            .then(response => {
                if (response.ok) {
                    const copy = response.clone();
                    caches.open(CACHE).then(cache => cache.put(request, copy));
                }
                return response;
            })
            .catch(() => caches.match(request).then(cached => cached || (request.mode === 'navigate' ? caches.match('./') : Response.error())))
    );
});
