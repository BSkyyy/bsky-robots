// sw.js — cachea el "app shell" para que la PWA abra al instante. Las llamadas
// a Supabase y a la API de Bluesky (otros dominios) NO se cachean.

const CACHE = 'bskytools-v10';
const SHELL = [
  './', './index.html', './styles.css', './app.js', './store.js', './charts.js',
  './supabase-config.js', './lib/supa.js', './lib/bsky.js', './lib/strategy.js', './lib/robot.js', './lib/prune.js',
  './manifest.webmanifest', './icon.svg',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const { request } = e; const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(caches.match(request).then((hit) => hit || fetch(request).then((res) => {
    const copy = res.clone(); caches.open(CACHE).then((c) => c.put(request, copy)).catch(() => {}); return res;
  }).catch(() => caches.match('./index.html'))));
});
