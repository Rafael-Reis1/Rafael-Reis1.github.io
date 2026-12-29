const CACHE_NAME = 'finance-app-v20261229e';
const urlsToCache = [
    '/finance/finance.html',
    '/finance/style.css?v=2912260410e',
    '/finance/css/base/variables.css?v=2912260410e',
    '/finance/css/base/reset.css?v=2912260410e',
    '/finance/css/layout/layout.css?v=2912260410e',
    '/finance/css/layout/header.css?v=2912260410e',
    '/finance/css/components/buttons.css?v=2912260410e',
    '/finance/css/components/forms.css?v=2912260410e',
    '/finance/css/components/filters.css?v=2912260410e',
    '/finance/css/components/dashboard.css?v=2912260410e',
    '/finance/css/components/charts.css?v=2912260410e',
    '/finance/css/components/transactions.css?v=2912260410e',
    '/finance/css/components/series.css?v=2912260410e',
    '/finance/css/components/subscriptions.css?v=2912260410e',
    '/finance/css/components/modals.css?v=2912260410e',
    '/finance/css/components/auth.css?v=2912260410e',
    '/finance/css/components/toast.css?v=2912260410e',
    '/finance/css/components/flatpickr.css?v=2912260410e',
    '/finance/css/components/stats.css?v=2912260410e',
    '/finance/css/components/hub.css?v=2912260410e',
    '/finance/css/components/expressive.css?v=2912260410e',
    '/finance/css/utils/animations.css?v=2912260410e',
    '/finance/css/utils/responsive.css?v=2912260410e',
    '/finance/app.js?v=2912260410e',
    '/finance/js/services/firebase.js',
    '/finance/js/utils/constants.js',
    '/finance/js/utils/categoryIcons.js',
    '/finance/js/utils/helpers.js',
    '/finance/js/components/CustomSelect.js',
    '/finance/js/store/financeManager.js',
    '/finance/js/domain/planningDomain.js',
    '/finance/js/ui/uiController.js',
    '/finance/js/ui/statsView.js',
    '/finance/js/ui/hubView.js',
    '/finance/koban-icon.svg?v=2912260410e',
    '/finance/icon-192.png',
    '/finance/icon-512.png',
    '/finance/icon-maskable.png',
    '/finance/icon-maskable.png?v=2912260410e',
    '/finance/manifest.json?v=2912260410e',
    '/favicon.svg?v=2912260410',
    '../assets/libs_comuns/firebase/10.7.1/firebase-app-compat.js?v=2912260410',
    '../assets/libs_comuns/firebase/10.7.1/firebase-auth-compat.js?v=2912260410',
    '../assets/libs_comuns/firebase/10.7.1/firebase-firestore-compat.js?v=2912260410',
    './lib/chart.js?v=2912260410',
    '../assets/libs_comuns/flatpickr/flatpickr.min.css?v=2912260410',
    '../assets/libs_comuns/flatpickr/flatpickr.js?v=2912260410',
    '../assets/libs_comuns/flatpickr/pt.js?v=2912260410',
    '../assets/libs_comuns/fonts.css?v=2912260410'
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => cache.addAll(urlsToCache))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(cacheNames => {
            return Promise.all(
                cacheNames.map(cacheName => {
                    if (cacheName !== CACHE_NAME) {
                        return caches.delete(cacheName);
                    }
                })
            );
        }).then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', event => {
    if (event.request.method !== 'GET') return;

    if (!event.request.url.startsWith('http://') && !event.request.url.startsWith('https://')) {
        return;
    }

    if (event.request.url.startsWith('https://firestore.googleapis.com') ||
        event.request.url.startsWith('https://www.googleapis.com') ||
        (event.request.url.includes('firebase') && !event.request.url.includes(self.location.origin))) {
        return;
    }

    event.respondWith(
        fetch(event.request)
            .then(response => {
                if (!response || response.status !== 200 || (response.type !== 'basic' && response.type !== 'cors')) {
                    return response;
                }

                const responseToCache = response.clone();
                caches.open(CACHE_NAME)
                    .then(cache => {
                        cache.put(event.request, responseToCache);
                    });
                return response;
            })
            .catch(() => {
                return caches.match(event.request);
            })
    );
});
