/*
 * Service worker: lets the app open offline and shows alert notifications.
 *
 * - The app shell (page, scripts, styles, icons, Earth textures) is cached when the worker installs.
 * - Orbit data (data/*.json) is fetched fresh when online and falls back to the last copy offline.
 * - Everything else on this site is cached the first time it is used.
 * - Requests to other sites (CelesTrak) are left alone.
 *
 * "__BUILD__" is replaced with a timestamp at build time (scripts/stamp-sw.mjs), so every deploy
 * installs a new worker and a new cache, and the old cache is deleted when it takes over.
 */
const VERSION = '__BUILD__';
const CACHE = `sat-tracker-${VERSION}`;

const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './favicon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './textures/earth_day.jpg',
  './textures/earth_night.jpg',
];

/** Files a document or script refers to by relative path, e.g. "./assets/index-abc.js". */
function referencedAssets(text) {
  const found = new Set();
  for (const m of text.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)) found.add(m[1]);
  for (const m of text.matchAll(/assets\/[\w.-]+\.(?:js|wasm|css)/g)) found.add('./' + m[0]);
  return found;
}

async function precache() {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL);
  // Hashed bundle names are only known from the built page, and the worker script from the bundle.
  const html = await (await cache.match('./index.html')).text();
  const assets = referencedAssets(html);
  const extra = new Set();
  for (const url of assets) {
    await cache.add(url);
    if (url.endsWith('.js')) {
      const js = await (await cache.match(url)).text();
      for (const u of referencedAssets(js)) if (!assets.has(u)) extra.add(u);
    }
  }
  await Promise.all([...extra].map((u) => cache.add(u).catch(() => undefined)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('sat-tracker-') && key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

async function networkFirst(request, fallbackKey) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch (err) {
    const hit = (await cache.match(request, { ignoreSearch: true })) || (fallbackKey && (await cache.match(fallbackKey)));
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, './index.html'));
  } else if (url.pathname.includes('/data/')) {
    event.respondWith(networkFirst(request));
  } else {
    event.respondWith(cacheFirst(request));
  }
});

// Tapping a notification brings the app forward (or opens it).
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (windows.length > 0) return windows[0].focus();
      return self.clients.openWindow('./');
    })(),
  );
});
