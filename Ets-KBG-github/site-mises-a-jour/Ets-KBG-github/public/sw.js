/*
 * Ets KBG — fichiers de l'application gardés sur l'appareil, pour l'ouvrir et
 * vendre sans réseau. Les données (API) ne passent jamais par ce cache : elles
 * sont gérées par js/api.js (dernières lectures + file d'attente des ventes).
 */
const VERSION = '__VERSION__';
const CACHE = 'kbg-app-' + VERSION;
const SHELL = [
  '/', '/index.html', '/manifest.webmanifest', '/favicon.png', '/icon-192.png', '/icon-512.png',
  '/css/app.css', '/css/receipt.css', '/shared/units.js',
  '/js/api.js', '/js/receipt-render.js', '/js/ui.js', '/js/mobile.js', '/js/app.js',
  '/js/views/dashboard.js', '/js/views/sales.js', '/js/views/products.js', '/js/views/purchases.js',
  '/js/views/customers.js', '/js/views/expenses.js', '/js/views/reports.js', '/js/views/settings.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('kbg-app-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

function withTimeout(p, ms) { return new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error('délai')), ms); p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); }); }); }

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/latest.json' || url.pathname.endsWith('.exe') || url.pathname === '/sw.js') return;
  // Réseau d'abord (toujours la dernière version), copie locale si pas de réseau
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await withTimeout(fetch(req), 6000);
      if (res.ok && res.type === 'basic') cache.put(req.mode === 'navigate' ? '/' : req, res.clone());
      return res;
    } catch (_) {
      const hit = (await cache.match(req.mode === 'navigate' ? '/' : req, { ignoreSearch: true })) || (req.mode === 'navigate' ? await cache.match('/index.html') : null);
      return hit || new Response('Hors ligne', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  })());
});
