import type { Bookmark, CatalogRelease, Progress, SavedAsset } from "../types";

const DB_NAME = "appamada-library";
const DB_VERSION = 1;

type Stores = {
  bookmarks: Bookmark;
  progress: Progress;
  savedAssets: SavedAsset;
  catalogs: CatalogRelease;
};

let opening: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  if (!("indexedDB" in window)) return Promise.reject(new Error("IndexedDB is not available in this browser."));
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("bookmarks")) db.createObjectStore("bookmarks", { keyPath: "id" });
      if (!db.objectStoreNames.contains("progress")) db.createObjectStore("progress", { keyPath: "itemId" });
      if (!db.objectStoreNames.contains("savedAssets")) db.createObjectStore("savedAssets", { keyPath: "assetId" });
      if (!db.objectStoreNames.contains("catalogs")) db.createObjectStore("catalogs", { keyPath: "releaseId" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open the local library."));
  });
  return opening;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("The local library could not be read."));
  });
}

async function all<T extends keyof Stores>(store: T): Promise<Stores[T][]> {
  const db = await openDatabase();
  return requestResult(db.transaction(store, "readonly").objectStore(store).getAll());
}

async function put<T extends keyof Stores>(store: T, value: Stores[T]): Promise<void> {
  const db = await openDatabase();
  await requestResult(db.transaction(store, "readwrite").objectStore(store).put(value));
}

async function remove<T extends keyof Stores>(store: T, key: string): Promise<void> {
  const db = await openDatabase();
  await requestResult(db.transaction(store, "readwrite").objectStore(store).delete(key));
}

export const libraryStore = {
  getBookmarks: () => all("bookmarks"),
  setBookmark: (value: Bookmark) => put("bookmarks", value),
  removeBookmark: (bookmarkId: string) => remove("bookmarks", bookmarkId),
  getProgress: () => all("progress"),
  setProgress: (value: Progress) => put("progress", value),
  getSavedAssets: () => all("savedAssets"),
  setSavedAsset: (value: SavedAsset) => put("savedAssets", value),
  removeSavedAsset: (assetId: string) => remove("savedAssets", assetId),
  setCatalog: (value: CatalogRelease) => put("catalogs", value),
  getCatalogs: () => all("catalogs"),
};

export async function deleteLocalFile(fileName: string): Promise<void> {
  if (!("storage" in navigator) || !("getDirectory" in navigator.storage)) return;
  const directory = await navigator.storage.getDirectory();
  await directory.removeEntry(fileName).catch(() => undefined);
}
