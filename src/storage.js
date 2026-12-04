import { cacheKey, validPdfHeader } from "./utils.js";

const DB_NAME = "appamada-library";
const DB_VERSION = 1;
const PDF_CACHE = "appamada-pdfs-v1";
const STAGING_CACHE = "appamada-pdfs-staging-v1";
const activeDownloads = new Map();
const databasePromise = new Promise((resolve, reject) => {
  const request = indexedDB.open(DB_NAME, DB_VERSION);
  request.onupgradeneeded = () => {
    const db = request.result;
    db.createObjectStore("books", { keyPath: "id" });
    db.createObjectStore("assets", { keyPath: "cacheKey" });
    db.createObjectStore("settings", { keyPath: "key" });
    db.createObjectStore("positions", { keyPath: "bookId" });
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function operation(storeName, mode, callback) {
  const db = await databasePromise;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    let result;
    try { result = callback(store); } catch (error) { reject(error); return; }
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error("Local storage operation was interrupted."));
  });
}

const get = (store, key) => operation(store, "readonly", (s) => requestResult(s.get(key)));
const getAll = (store) => operation(store, "readonly", (s) => requestResult(s.getAll()));
const put = (store, value) => operation(store, "readwrite", (s) => { s.put(value); });
const remove = (store, key) => operation(store, "readwrite", (s) => { s.delete(key); });
const clear = (store) => operation(store, "readwrite", (s) => { s.clear(); });

export async function saveBooks(books) {
  const db = await databasePromise;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("books", "readwrite");
    const store = transaction.objectStore("books");
    books.forEach((book) => store.put(book));
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export const listBooks = () => getAll("books");
export const getSetting = async (key) => (await get("settings", key))?.value;
export const setSetting = (key, value) => put("settings", { key, value });
export const getPosition = (bookId) => get("positions", bookId);
export const setPosition = (position) => put("positions", position);
export const listPositions = () => getAll("positions");

function cacheRequest(key, staging = false) {
  return new Request(new URL(`__appamada_${staging ? "staging" : "offline"}/${key}`, location.origin));
}

export async function cachedAsset(asset) {
  const key = cacheKey(asset.id, asset.revision);
  const metadata = await get("assets", key);
  if (!metadata?.verified) return null;
  let blob = metadata.data || null;
  if (!blob && "caches" in window) {
    const cache = await caches.open(PDF_CACHE);
    const response = await cache.match(cacheRequest(key));
    if (response) blob = await response.blob();
  }
  if (!blob || !validPdfHeader(new Uint8Array(await blob.slice(0, 5).arrayBuffer()))) {
    await remove("assets", key);
    return null;
  }
  if (metadata.size != null && blob.size !== metadata.size) {
    if ("caches" in window) await (await caches.open(PDF_CACHE)).delete(cacheRequest(key));
    await remove("assets", key);
    return null;
  }
  await put("assets", { ...metadata, usedAt: Date.now() });
  return blob;
}

export async function cachedKeys() {
  const records = await getAll("assets");
  const available = [];
  for (const record of records) {
    const blob = await cachedAsset({ id: record.assetId, revision: record.revision });
    if (blob) available.push({ ...record, size: blob.size });
  }
  return available;
}

export async function cachedSize() {
  const entries = await cachedKeys();
  return entries.reduce((sum, entry) => sum + entry.size, 0);
}

async function evictToFit(requiredBytes, protectedKey) {
  if (!navigator.storage?.estimate || !Number.isFinite(requiredBytes)) return;
  const { quota = Infinity, usage = 0 } = await navigator.storage.estimate();
  const safety = Math.max(8 * 1024 * 1024, quota * 0.03);
  let remaining = quota - usage - requiredBytes - safety;
  if (remaining >= 0) return;
  const entries = (await getAll("assets")).filter((entry) => entry.cacheKey !== protectedKey).sort((a, b) => a.usedAt - b.usedAt);
  const pdfCache = "caches" in window ? await caches.open(PDF_CACHE) : null;
  for (const entry of entries) {
    if (pdfCache) await pdfCache.delete(cacheRequest(entry.cacheKey));
    await remove("assets", entry.cacheKey);
    remaining += entry.size || 0;
    if (remaining >= 0) break;
  }
  if (remaining < 0) throw new DOMException("Not enough browser storage is available for this PDF.", "QuotaExceededError");
}

async function verifyStream(stream, expectedLength) {
  const reader = stream.getReader();
  let length = 0;
  let first = new Uint8Array(0);
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (first.byteLength < 5) {
        const prefix = value.slice(0, 5 - first.byteLength);
        const joined = new Uint8Array(first.byteLength + prefix.byteLength);
        joined.set(first);
        joined.set(prefix, first.byteLength);
        first = joined;
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (!validPdfHeader(first)) throw new Error("The downloaded file is not a PDF.");
  if (expectedLength !== null && expectedLength !== undefined && length !== expectedLength) {
    throw new Error("The downloaded PDF was incomplete. Try again when your connection is stable.");
  }
  return length;
}

export async function downloadAndCache(asset, url, onProgress = () => {}) {
  const key = cacheKey(asset.id, asset.revision);
  const pending = activeDownloads.get(key);
  if (pending) return pending;
  const promise = downloadAndCacheOnce(asset, url, onProgress);
  activeDownloads.set(key, promise);
  try {
    return await promise;
  } finally {
    if (activeDownloads.get(key) === promise) activeDownloads.delete(key);
  }
}

async function downloadAndCacheOnce(asset, url, onProgress) {
  const key = cacheKey(asset.id, asset.revision);
  const existing = await cachedAsset(asset);
  if (existing) return existing;
  try {
    await evictToFit(asset.byteLength, key);
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error(`The PDF could not be downloaded (${response.status}).`);
    if (!response.body) throw new Error("This browser cannot stream the PDF for offline storage.");
    let size;
    let blob;
    if ("caches" in window) {
      const staging = await caches.open(STAGING_CACHE);
      const [cacheStream, verificationStream] = response.body.tee();
      const stagedResponse = new Response(cacheStream, { status: response.status, statusText: response.statusText, headers: response.headers });
      const cachePromise = staging.put(cacheRequest(key, true), stagedResponse);
      const verifyPromise = verifyStream(verificationStream, asset.byteLength ?? null).then((length) => { size = length; onProgress(length); });
      try {
        await Promise.all([cachePromise, verifyPromise]);
      } catch (error) {
        await staging.delete(cacheRequest(key, true));
        throw error;
      }
      const staged = await staging.match(cacheRequest(key, true));
      const finalCache = await caches.open(PDF_CACHE);
      await finalCache.put(cacheRequest(key), staged);
      await staging.delete(cacheRequest(key, true));
    } else {
      blob = await response.blob();
      if (!validPdfHeader(new Uint8Array(await blob.slice(0, 5).arrayBuffer()))) throw new Error("The downloaded file is not a PDF.");
      if (asset.byteLength != null && blob.size !== asset.byteLength) throw new Error("The downloaded PDF was incomplete. Try again when your connection is stable.");
      size = blob.size;
    }
    const metadata = { cacheKey: key, assetId: asset.id, bookId: asset.bookId, revision: asset.revision,
      filename: asset.filename, size, verified: true, cachedAt: Date.now(), usedAt: Date.now(), ...(blob ? { data: blob } : {}) };
    await put("assets", metadata);
    return blob || (await (await caches.open(PDF_CACHE)).match(cacheRequest(key))).blob();
  } catch (error) {
    if ("caches" in window) {
      await (await caches.open(STAGING_CACHE)).delete(cacheRequest(key, true)).catch(() => {});
      await (await caches.open(PDF_CACHE)).delete(cacheRequest(key)).catch(() => {});
    }
    if (error?.name === "QuotaExceededError") throw new Error("Your browser is low on storage. Clear some offline PDFs in Settings, then try again.");
    throw error;
  }
}

export async function clearPdfCache() {
  if ("caches" in window) {
    await caches.delete(PDF_CACHE);
    await caches.delete(STAGING_CACHE);
  }
  await clear("assets");
}

export async function recoverOrphans() {
  if (!("caches" in window)) return;
  const assets = await getAll("assets");
  const known = new Set(assets.map((entry) => entry.cacheKey));
  for (const [name, prefix] of [[STAGING_CACHE, "staging"], [PDF_CACHE, "offline"]]) {
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      const key = new URL(request.url).pathname.split("/").pop();
      if (prefix === "staging" || !known.has(key)) await cache.delete(request);
    }
  }
}

export async function getCachedPdf(asset) {
  const blob = await cachedAsset(asset);
  if (!blob) return null;
  return new Uint8Array(await blob.arrayBuffer());
}

export async function allStoredBooks() {
  return listBooks();
}
