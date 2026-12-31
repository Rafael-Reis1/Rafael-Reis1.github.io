const CACHE_NAME = 'leitor-logs-?v=3012262244';
const urlsToCache = [
    './leitor.html',
    './style.css?v=3012262244',
    './app.js?v=3012262244',
    './logWorker.js?v=3012262244',
    './manifest.json?v=3012262244',
    './assets/upload.webp?v=3012262244',
    './assets/upload_blue.webp?v=3012262244',
    '../assets/libs_comuns/fonts.css?v=3012262244',
    '../imgs/arrow_back_white.webp?v=3012262244',
    '../favicon.svg?v=3012262244'
];

self.addEventListener('install', (event) => {
    self.skipWaiting();
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(urlsToCache))
    );
});

self.addEventListener('activate', (event) => {
    const cacheWhitelist = [CACHE_NAME];
    event.waitUntil(
        caches.keys().then((cacheNames) =>
            Promise.all(
                cacheNames.map((cacheName) => {
                    if (!cacheWhitelist.includes(cacheName)) {
                        return caches.delete(cacheName);
                    }
                    return null;
                })
            )
        ).then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    if (event.request.method !== 'GET') return;
    const reqUrl = new URL(event.request.url);
    if (reqUrl.origin !== self.location.origin) return;

    event.respondWith(
        fetch(event.request)
            .then((networkResponse) => {
                if (networkResponse && networkResponse.ok) {
                    const copy = networkResponse.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
                }
                return networkResponse;
            })
            .catch(() =>
                caches.match(event.request).then((cached) => cached || caches.match(event.request, { ignoreSearch: true }))
            )
    );
});
