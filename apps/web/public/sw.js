// MedAtlas v2 Offline-First Service Worker (Stage 12 — Safe Shell + Isolated Anatomy Pack Cache)
// - Only cleans old known MedAtlas shell caches (`medatlas-v2-shell-*`), strictly preserving
//   `medatlas-anatomy-pack-v1` and any unrelated origin caches.
// - Never caches authorized requests, Google Drive API, or local Ollama endpoints.
// - Never silently caches unselected `/anatomy/models/*.glb` in the general shell cache;
//   GLB models are served from the explicit per-region `medatlas-anatomy-pack-v1` cache when offline.

const SHELL_CACHE_PREFIX = 'medatlas-v2-shell-';
const SHELL_CACHE_NAME = 'medatlas-v2-shell-v2';
const ANATOMY_PACK_CACHE_NAME = 'medatlas-anatomy-pack-v1';

const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './anatomy/atlas-catalog.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(SHELL_ASSETS.map((asset) => cache.add(asset)))
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (k) =>
                k.startsWith(SHELL_CACHE_PREFIX) &&
                k !== SHELL_CACHE_NAME &&
                k !== ANATOMY_PACK_CACHE_NAME
            )
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  // Never intercept or cache requests carrying Authorization credentials
  if (req.headers && req.headers.has('Authorization')) return;

  const url = new URL(req.url);
  // Strictly same-origin only (excludes googleapis.com, Ollama 11434/11435, LWW, etc.)
  if (url.origin !== self.location.origin) return;

  // Navigation: network-first with shell fallback (works under /medatlas/ subpath)
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(SHELL_CACHE_NAME).then((c) => c.put('./index.html', clone));
          }
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Per-region 3D Anatomy GLB models & region manifests:
  // Serve from explicit `medatlas-anatomy-pack-v1` if downloaded; NEVER silently stuff unselected GLBs into shell cache!
  if (url.pathname.includes('/anatomy/models/') || url.pathname.includes('/anatomy/regions/')) {
    event.respondWith(
      caches.open(ANATOMY_PACK_CACHE_NAME).then((packCache) =>
        packCache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req);
        })
      )
    );
    return;
  }

  // Static app shell & hashed JS/CSS chunks: cache-first with network populate
  event.respondWith(
    caches.open(SHELL_CACHE_NAME).then((shellCache) =>
      shellCache.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok && res.type === 'basic') {
            const clone = res.clone();
            shellCache.put(req, clone);
          }
          return res;
        });
      })
    )
  );
});
