/*
 * Shohra service worker — app-shell PWA only.
 *
 * PRIVACY RULE: private and encrypted media, playback manifests, segments,
 * API calls, SSE streams and any request carrying auth/range headers are
 * NEVER cached or intercepted. Only public static shell assets are cached.
 */
const VERSION = 'shohra-shell-v1';
const SHELL = ['/offline.html', '/manifest.webmanifest', '/icons/icon.svg', '/icons/maskable.svg'];

// Never touch these paths: API, tokenized playback, private storage, live streams.
const PRIVATE_PREFIXES = ['/api/', '/media/', '/storage/', '/playback/', '/live/', '/events'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => undefined),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Cross-origin (CDN, media servers, fonts) is left to the browser/network.
  if (url.origin !== self.location.origin) return;
  // Private/encrypted content and anything authenticated or ranged: network only, no caching.
  if (PRIVATE_PREFIXES.some((p) => url.pathname.startsWith(p))) return;
  if (req.headers.has('range') || req.headers.has('authorization') || req.headers.has('cookie')) return;

  // Navigations: network first, offline shell as fallback.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('/offline.html').then((r) => r || Response.error())),
    );
    return;
  }

  // Hashed build assets: cache first, then network.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res && res.ok && res.type === 'basic') {
              const copy = res.clone();
              caches.open(VERSION).then((cache) => cache.put(req, copy));
            }
            return res;
          }),
      ),
    );
  }
});
