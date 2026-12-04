const CACHE_NAME = "appamada-shell-v1";
const SHELL = __APP_SHELL__;
const scope = self.registration.scope;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL.map((path) => new URL(path, scope).toString()))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("appamada-shell-") && key !== CACHE_NAME).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || /\/v1\/|\/healthz$|__appamada_(offline|staging)/.test(url.pathname)) return;
  if (!url.pathname.startsWith(new URL(scope).pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    if (request.mode === "navigate") {
      try {
        const fresh = await fetch(request);
        if (fresh.ok) return fresh;
      } catch { /* Return the saved app shell below. */ }
      return (await cache.match(new URL("index.html", scope).toString(), { ignoreVary: true })) || Response.error();
    }
    const saved = await cache.match(request, { ignoreVary: true });
    if (saved) return saved;
    const fresh = await fetch(request);
    if (fresh.ok && fresh.type !== "opaque") await cache.put(request, fresh.clone());
    return fresh;
  })());
});
