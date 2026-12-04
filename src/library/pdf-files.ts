import type { BookItem } from "../types";
import { getFile, saveViewedBook } from "./db";

export type FileErrorCode = "network" | "not_found" | "withdrawn" | "unavailable" | "invalid";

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

export async function fetchPdf(
  item: BookItem,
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

  const blob = new Blob(chunks, { type: "application/pdf" });
  if (!(await looksLikePdf(blob))) throw new FileError("invalid");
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
  const { blob, byteLength } = await fetchPdf(item, { onProgress });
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

export async function exportPdf(
  item: BookItem,
  options: { signal: AbortSignal; onProgress: ProgressListener },
): Promise<Blob> {
  const cached = await getFile(item.id, item.revision).catch(() => null);
  if (cached) return cached;
  const { blob } = await fetchPdf(item, options);
  return blob;
}

export function pdfFileName(title: string): string {
  const base = title
    .normalize("NFC")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .trim();
  return `${base || "appamada-book"}.pdf`;
}

interface SavePickerWindow {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<FileSystemFileHandle>;
}

export async function saveToDevice(blob: Blob, suggestedName: string): Promise<"saved" | "cancelled"> {
  const picker = (window as SavePickerWindow).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker({
        suggestedName,
        types: [{ description: "PDF document", accept: { "application/pdf": [".pdf"] } }],
      });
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
