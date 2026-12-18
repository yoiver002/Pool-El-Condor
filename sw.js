const CACHE_NAME = 'bola8-tv-v2';

const LOCAL_ASSETS = [
  './',
  './index.html',
  './style.css',
  './game.js',
  './controller.html',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './icon-512-maskable.png'
];

const CDN_ASSETS = [
  'https://cdnjs.cloudflare.com/ajax/libs/three.js/0.158.0/three.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/peerjs/1.5.4/peerjs.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js'
];

const ALLOWED_HOSTS = new Set([self.location.hostname, 'cdnjs.cloudflare.com']);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.allSettled(
      LOCAL_ASSETS.map(async (url) => {
        const res = await fetch(url, { cache: 'reload' });
        if (res.ok) {
          await cache.put(url, res);
        }
      })
    );
    await Promise.allSettled(
      CDN_ASSETS.map(async (url) => {
        const res = await fetch(url);
        if (res.ok || res.type === 'opaque') {
          await cache.put(url, res);
        }
      })
    );
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (!ALLOWED_HOSTS.has(url.hostname)) return;

  // HTML / navegaciones: red primero, caché como respaldo (ignorando ?room=...)
  if (req.mode === 'navigate' || url.pathname.endsWith('.html')) {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        if (fresh && fresh.ok) {
          const cache = await caches.open(CACHE_NAME);
          const cacheKey = url.pathname.endsWith('/controller.html')
            ? './controller.html'
            : req;
          cache.put(cacheKey, fresh.clone());
        }
        return fresh;
      } catch {
        const cached = await caches.match(req, { ignoreSearch: true });
        if (cached) return cached;
        if (url.pathname.endsWith('/controller.html')) {
          return (await caches.match('./controller.html')) || Response.error();
        }
        return (await caches.match('./index.html')) || Response.error();
      }
    })());
    return;
  }

  // Archivos locales y CDN: caché primero, luego red
  event.respondWith((async () => {
    const cached = await caches.match(req);
    if (cached) return cached;

    try {
      const fresh = await fetch(req);
      if (fresh && (fresh.ok || fresh.type === 'opaque')) {
        const cache = await caches.open(CACHE_NAME);
        cache.put(req, fresh.clone());
      }
      return fresh;
    } catch {
      return Response.error();
    }
  })());
});
