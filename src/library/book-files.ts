import { ApiError, fetchItem } from "../api";
import type { BookItem, CatalogName, FileFormat } from "../types";
import { getFile, getViewed, saveViewedBook } from "./db";

export type FileErrorCode = "network" | "not_found" | "withdrawn" | "unavailable" | "invalid" | "invalid_audio";

export class FileError extends Error {
  constructor(readonly code: FileErrorCode) {
    super(code);
  }
}

export interface Progress {
  received: number;
  total: number | null;
}

type ProgressListener = (progress: Progress) => void;

export function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function errorForStatus(status: number): FileErrorCode {
  if (status === 404) return "not_found";
  if (status === 410) return "withdrawn";
  return "unavailable";
}

async function looksLikePdf(blob: Blob): Promise<boolean> {
  const decoder = new TextDecoder("latin1");
  const head = decoder.decode(await blob.slice(0, 1024).arrayBuffer());
  const tail = decoder.decode(await blob.slice(Math.max(0, blob.size - 1024)).arrayBuffer());
  return head.includes("%PDF-") && tail.includes("%%EOF");
}

async function looksLikeMp3(blob: Blob): Promise<boolean> {
  const head = new Uint8Array(await blob.slice(0, 1024).arrayBuffer());
  if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) return true;
  for (let i = 0; i + 1 < head.length; i++) {
    if (head[i] === 0xff && (head[i + 1] & 0xe6) === 0xe2) return true;
  }
  return false;
}

async function fetchFile(
  item: BookItem,
  format: FileFormat,
  options: { signal?: AbortSignal; onProgress?: ProgressListener } = {},
): Promise<{ blob: Blob; byteLength: number }> {
  let response: Response;
  try {
    response = await fetch(item.contentUrl, { signal: options.signal });
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new FileError("network");
  }
  if (!response.ok) throw new FileError(errorForStatus(response.status));
  const body = response.body;
  if (!body) throw new FileError("network");

  const total = Number(response.headers.get("Content-Length")) || null;
  const reader = body.getReader();
  const chunks: BlobPart[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value as Uint8Array<ArrayBuffer>);
      received += value.byteLength;
      options.onProgress?.({ received, total });
    }
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new FileError("network");
  }
  if (total !== null && received !== total) throw new FileError("network");

  const blob = new Blob(chunks, { type: format === "pdf" ? "application/pdf" : "audio/mpeg" });
  if (format === "pdf") {
    if (!(await looksLikePdf(blob))) throw new FileError("invalid");
  } else if (!(await looksLikeMp3(blob))) {
    throw new FileError("invalid_audio");
  }
  return { blob, byteLength: received };
}

interface Transfer {
  promise: Promise<Blob>;
  listeners: Set<ProgressListener>;
}

const transfers = new Map<string, Transfer>();

async function loadForViewing(item: BookItem, onProgress: ProgressListener): Promise<Blob> {
  const cached = await getFile(item.id, item.revision).catch(() => null);
  if (cached) return cached;
  const { blob, byteLength } = await fetchFile(item, "pdf", { onProgress });
  void navigator.storage?.persist?.().catch(() => undefined);
  await saveViewedBook(item, { blob, byteLength }).catch(() => undefined);
  return blob;
}

export function obtainPdf(item: BookItem, onProgress?: ProgressListener): Promise<Blob> {
  const key = `${item.id}@${item.revision}`;
  let transfer = transfers.get(key);
  if (!transfer) {
    const listeners = new Set<ProgressListener>();
    const promise = loadForViewing(item, (progress) => listeners.forEach((listener) => listener(progress))).finally(() =>
      transfers.delete(key),
    );
    transfer = { promise, listeners };
    transfers.set(key, transfer);
  }
  if (onProgress) transfer.listeners.add(onProgress);
  return transfer.promise;
}

export async function exportFile(
  item: BookItem,
  format: FileFormat,
  options: { signal: AbortSignal; onProgress: ProgressListener },
): Promise<Blob> {
  const cached = await getFile(item.id, item.revision).catch(() => null);
  if (cached) return cached;
  const { blob } = await fetchFile(item, format, options);
  return blob;
}

export async function resolveItem(catalog: CatalogName, id: string, known: BookItem | null): Promise<BookItem> {
  if (known) return known;
  const viewed = await getViewed(id).catch(() => null);
  try {
    return await fetchItem(catalog, id);
  } catch (error) {
    if (error instanceof ApiError && error.code === "network" && viewed) return viewed.item;
    throw error;
  }
}

export function fileNameFor(title: string, format: FileFormat): string {
  const base = title
    .normalize("NFC")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .trim();
  const fallback = format === "pdf" ? "appamada-book" : "appamada-audio";
  return `${base || fallback}.${format}`;
}

interface SavePickerWindow {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<FileSystemFileHandle>;
}

function pickerTypeFor(format: FileFormat): { description: string; accept: Record<string, string[]> } {
  return format === "pdf"
    ? { description: "PDF document", accept: { "application/pdf": [".pdf"] } }
    : { description: "MP3 audio", accept: { "audio/mpeg": [".mp3"] } };
}

export async function saveToDevice(blob: Blob, suggestedName: string, format: FileFormat): Promise<"saved" | "cancelled"> {
  const picker = (window as SavePickerWindow).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker({ suggestedName, types: [pickerTypeFor(format)] });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return "saved";
    } catch (error) {
      if (isAbort(error)) return "cancelled";
      throw error;
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = suggestedName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return "saved";
}
