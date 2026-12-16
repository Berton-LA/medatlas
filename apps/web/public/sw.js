// MedAtlas v2 Offline-First Service Worker (Stage 12 — Safe Shell + Isolated Anatomy Pack Cache)
// - Only cleans old known MedAtlas shell caches (`medatlas-v2-shell-*`), strictly preserving
//   `medatlas-anatomy-pack-v1` and any unrelated origin caches.
// - Never caches authorized requests, Google Drive API, or local Ollama endpoints.
// - Never silently caches unselected `/anatomy/models/*.glb` in the general shell cache;
//   GLB models are served from the explicit per-region `medatlas-anatomy-pack-v1` cache when offline.

const SHELL_CACHE_PREFIX = 'medatlas-v2-shell-';
const SHELL_CACHE_NAME = 'medatlas-v2-shell-v3';
const ANATOMY_PACK_CACHE_NAME = 'medatlas-anatomy-pack-v1';

const SHELL_ASSETS = [
  './manifest.webmanifest',
  './icon.svg',
  './anatomy/atlas-catalog.json',
];

// Pages may keep a previous HTML response at the bare path for ten minutes.
// Only vary the public shell request. Preserve deep links and the visible URL.
function fetchShell() {
  const url = new URL(self.registration.scope);
  url.searchParams.set('ma_shell', String(Math.floor(Date.now() / 60000)));
  return fetch(url.href, { cache: 'no-store', credentials: 'omit' });
}

async function storeShell(cache, response) {
  if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return;
  // Always keep the previous offline entry until the replacement bundle is available.
  const html = await response.clone().text();
  const files = [...html.matchAll(/(?:src|href)="(\.\/assets\/[\w.-]+\.(?:js|css))"/g)].map(m => m[1]);
  if (!files.some(f => f.endsWith('.js'))) return;
  await Promise.all(files.map(async file => {
    if (!await cache.match(file)) await cache.add(file);
  }));
  await cache.put('./index.html', response);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE_NAME)
      .then((cache) =>
        Promise.allSettled([...SHELL_ASSETS.map((asset) => cache.add(asset)), fetchShell().then(res => storeShell(cache, res))])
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
  // The controlled page owns credentials. Relay one bounded range only.
  // Never put the stream, its authorization or any bytes in a cache.
  const media = new URL('_lecture/', self.registration.scope);
  if (url.href.startsWith(media.href)) {
    event.respondWith((async () => {
      const client = await self.clients.get(event.clientId);
      const nonce = url.href.slice(media.href.length);
      if (!client || !client.url.startsWith(self.registration.scope) || !/^[a-f0-9-]{36}$/.test(nonce)) return new Response(null,{status:403});
      const {port1,port2} = new MessageChannel();
      const result = new Promise(resolve=>{
        const timeout=setTimeout(()=>resolve({error:true}),22000);
        port1.onmessage=e=>{clearTimeout(timeout);resolve(e.data)};
      });
      client.postMessage({type:'lecture-range',nonce,range:req.headers.get('Range')||'bytes=0-'},[port2]);
      const reply=await result;
      port1.close();
      if(reply.error)return new Response(null,{status:416,headers:{'Cache-Control':'no-store'}});
      return new Response(reply.bytes,{status:206,headers:{
        'Content-Range':reply.content,'Accept-Ranges':'bytes','Content-Length':String(reply.bytes.byteLength),
        'Content-Type':/^(video|audio)\//.test(reply.mime)?reply.mime:'video/mp4',
        'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'
      }});
    })());
    return;
  }
  if (/\/MedAtlas-(Media|eeClass)-.*\.zip(\.sha256)?$/.test(url.pathname)) return;
  // Strictly same-origin only (excludes googleapis.com, Ollama 11434/11435, LWW, etc.)
  if (url.origin !== self.location.origin) return;
  // The portable desktop build and its digest must come from the same current release.
  if (/\/MedAtlas-Windows-[\d.]+\.zip(?:\.sha256)?$/.test(url.pathname)) return;

  // Navigation: network-first with shell fallback (works under /medatlas/ subpath)
  if (req.mode === 'navigate') {
    const root = new URL(self.registration.scope);
    const shell = url.pathname === root.pathname || url.pathname === root.pathname + 'index.html';
    const network = shell && !url.search ? fetchShell() : fetch(req);
    if (shell) {
      event.waitUntil(network.then(res => {
        const clone = res.clone();
        return caches.open(SHELL_CACHE_NAME).then(cache => storeShell(cache, clone));
      }).catch(() => undefined));
    }
    event.respondWith(network.catch(() => caches.match('./index.html')));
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
