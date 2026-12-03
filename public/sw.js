const SHELL = "appamada-shell-v1";
const CORE = ["/", "/manifest.webmanifest", "/favicon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("appamada-") && key !== SHELL).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_local/")) {
    event.respondWith(serveLocalFile(request, decodeURIComponent(url.pathname.slice("/_local/".length))));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).then((response) => {
      if (response.ok) caches.open(SHELL).then((cache) => cache.put("/", response.clone()));
      return response;
    }).catch(async () => (await caches.match("/")) || Response.error()));
    return;
  }

  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/catalog/")) {
    event.respondWith(caches.open(SHELL).then(async (cache) => {
      const cached = await cache.match(request);
      const update = fetch(request).then((response) => {
        if (response.ok) cache.put(request, response.clone());
        return response;
      });
      return cached || update;
    }));
  }
});

async function serveLocalFile(request, fileName) {
  try {
    const root = await self.navigator.storage.getDirectory();
    const handle = await root.getFileHandle(fileName);
    const file = await handle.getFile();
    const range = request.headers.get("Range");
    const headers = new Headers({
      "Content-Type": file.type || mimeFromName(fileName),
      "Accept-Ranges": "bytes",
      "Content-Length": String(file.size),
      "Cache-Control": "no-store",
    });
    if (!range) return new Response(file, { headers });

    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${file.size}` } });
    let start = match[1] ? Number(match[1]) : Math.max(0, file.size - Number(match[2]));
    let end = match[1] && match[2] ? Number(match[2]) : file.size - 1;
    if (start >= file.size || end < start) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${file.size}` } });
    end = Math.min(end, file.size - 1);
    headers.set("Content-Length", String(end - start + 1));
    headers.set("Content-Range", `bytes ${start}-${end}/${file.size}`);
    return new Response(file.slice(start, end + 1), { status: 206, headers });
  } catch {
    return new Response("This saved item is no longer available on this device.", { status: 404 });
  }
}

function mimeFromName(name) {
  if (name.endsWith(".pdf")) return "application/pdf";
  if (name.endsWith(".mp3")) return "audio/mpeg";
  if (name.endsWith(".mp4")) return "video/mp4";
  return "application/octet-stream";
}
