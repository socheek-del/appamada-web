import type { BookItem } from "../types";

const DB_NAME = "appamada-library";
const DB_VERSION = 1;

export interface ViewedRecord {
  id: string;
  item: BookItem;
  page: number;
  lastViewed: string;
}

export interface FileRecord {
  id: string;
  revision: string;
  blob: Blob;
  byteLength: number;
}

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("viewed", { keyPath: "id" });
      db.createObjectStore("files", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      opening = null;
      reject(request.error);
    };
  });
  return opening;
}

function run<T>(
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => IDBRequest<T> | void,
): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(stores, mode);
        const request = work(tx);
        tx.oncomplete = () => resolve(request?.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error("transaction aborted"));
      }),
  );
}

export async function getFile(id: string, revision: string): Promise<Blob | null> {
  let record: FileRecord | undefined;
  await run<FileRecord | undefined>(["files"], "readonly", (tx) => {
    const request = tx.objectStore("files").get(id);
    request.onsuccess = () => {
      record = request.result as FileRecord | undefined;
    };
    return request;
  });
  return record && record.revision === revision ? record.blob : null;
}

export function saveViewedBook(item: BookItem, file: { blob: Blob; byteLength: number }): Promise<void> {
  return run(["viewed", "files"], "readwrite", (tx) => {
    const viewed: ViewedRecord = { id: item.id, item, page: 1, lastViewed: new Date().toISOString() };
    const existing = tx.objectStore("viewed");
    const readPage = existing.get(item.id);
    readPage.onsuccess = () => {
      const previous = readPage.result as ViewedRecord | undefined;
      if (previous) viewed.page = previous.page;
      existing.put(viewed);
    };
    const record: FileRecord = { id: item.id, revision: item.revision, blob: file.blob, byteLength: file.byteLength };
    tx.objectStore("files").put(record);
  }).then(() => undefined);
}

export async function getViewed(id: string): Promise<ViewedRecord | null> {
  let record: ViewedRecord | undefined;
  await run<ViewedRecord | undefined>(["viewed"], "readonly", (tx) => {
    const request = tx.objectStore("viewed").get(id);
    request.onsuccess = () => {
      record = request.result as ViewedRecord | undefined;
    };
    return request;
  });
  return record ?? null;
}

export async function listViewed(): Promise<ViewedRecord[]> {
  let records: ViewedRecord[] = [];
  await run<ViewedRecord[]>(["viewed"], "readonly", (tx) => {
    const request = tx.objectStore("viewed").getAll();
    request.onsuccess = () => {
      records = request.result as ViewedRecord[];
    };
    return request;
  });
  return records.sort((a, b) => b.lastViewed.localeCompare(a.lastViewed));
}

export function savePage(id: string, page: number): Promise<void> {
  return run(["viewed"], "readwrite", (tx) => {
    const store = tx.objectStore("viewed");
    const request = store.get(id);
    request.onsuccess = () => {
      const record = request.result as ViewedRecord | undefined;
      if (record && record.page !== page) store.put({ ...record, page });
    };
  }).then(() => undefined);
}
