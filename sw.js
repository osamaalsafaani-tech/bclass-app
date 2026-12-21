const CACHE_NAME = 'bclass-enterprise-v66';
const STATIC_ASSETS = [
  './',
  './index.html',
  './admin.html',
  './manifest.json',
  './assets/company-logo.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './i18n/ar.json',
  './i18n/en.json',
  './css/theme.css',
  './css/app.css',
  './css/admin.css',
  './js/config.js',
  './js/i18n.js',
  './js/db-offline.js',
  './js/gps-guard.js',
  './js/native-bg-gps.js',
  './js/camera-utils.js',
  './js/rep-app.js',
  './js/admin-app.js',
  './products-data.js',
  './routes-data.js'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (e.request.url.includes('supabase.co')) {
    e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
    return;
  }
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res && res.status === 200) {
          const ct = res.headers.get('content-type') || '';
          const urlPath = new URL(e.request.url).pathname;
          const isStaticAsset = /\.(css|js|png|jpg|svg|json)$/i.test(urlPath);
          if (!(isStaticAsset && ct.includes('text/html'))) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(e.request, clone));
          }
        }
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
