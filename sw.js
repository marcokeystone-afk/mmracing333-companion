// Offline shell: the app files are cached; data lives in IndexedDB. Microsoft sign-in and OneDrive are never cached.
const CACHE = 'mmr333-shell-v20';
const SHELL = ['./', 'index.html', 'version.json', 'styles.css', 'manifest.webmanifest', 'js/app.js', 'js/auth.js', 'js/consumables.js', 'js/stopwatch.js', 'js/crypto.js', 'js/desk.js', 'js/ui.js', 'js/graph.js', 'js/i18n.js', 'js/store.js', 'js/sync.js', 'js/tracks.js', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Network first, revalidated with the server (GitHub Pages lets browsers cache files for 10 minutes;
  // 'no-cache' asks the server every time, so a new version arrives on the next start). Cached copy when offline.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(res => {
    if (res.ok && !url.search) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
