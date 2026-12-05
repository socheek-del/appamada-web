import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import type { Fetcher } from "./fetcher";
import { type BookRecord, extensionFor, mediaTypeFor, sortKeyFor } from "./model";
import type { CatalogStore, PageAnchor } from "./store";

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;

export interface BookItem {
  id: string;
  title: string;
  author: string | null;
  language: string | null;
  revision: string;
  contentUrl: string;
  sourcePage: string;
}

interface Cursor {
  generation: number;
  sortKey: string;
  id: string;
}

export interface ApiOptions {
  books: CatalogStore;
  audio: CatalogStore;
  fetcher: Fetcher;
}

export async function handleApi(req: IncomingMessage, res: ServerResponse, options: ApiOptions): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  const method = req.method ?? "GET";
  const parts = url.pathname.split("/").filter(Boolean);
  const store = parts[0] === "v1" ? catalogStore(parts[1], options) : null;
  if (!store) return sendJson(res, 404, { error: "not_found" });
  const base = `/v1/${parts[1]}`;
  try {
    if (method !== "GET" && method !== "HEAD") return sendJson(res, 405, { error: "method_not_allowed" }, { Allow: "GET, HEAD" });
    if (parts.length === 2) return await listItems(url, res, store, base);
    if (parts.length === 3) return await getItem(decodeURIComponent(parts[2]), res, store, base);
    if (parts.length === 6 && parts[3] === "revisions" && parts[5] === "content") {
      return await streamContent(decodeURIComponent(parts[2]), decodeURIComponent(parts[4]), req, res, method === "HEAD", {
        store,
        fetcher: options.fetcher,
      });
    }
    return sendJson(res, 404, { error: "not_found" });
  } catch (error) {
    console.error("api error", error);
    if (!res.headersSent) sendJson(res, 500, { error: "internal" });
    else res.destroy();
  }
}

function catalogStore(segment: string | undefined, options: ApiOptions): CatalogStore | null {
  if (segment === "books") return options.books;
  if (segment === "audio") return options.audio;
  return null;
}

async function listItems(url: URL, res: ServerResponse, store: CatalogStore, base: string): Promise<void> {
  const limit = parseLimit(url.searchParams.get("limit"));
  if (limit === null) return sendJson(res, 400, { error: "invalid_limit" });
  const meta = await store.currentMeta();
  if (!meta) return sendJson(res, 503, { error: "catalog_not_ready" }, { "Retry-After": "60" });

  let generation = meta.generation;
  let after: PageAnchor | null = null;
  const cursorParam = url.searchParams.get("cursor");
  if (cursorParam !== null) {
    const cursor = decodeCursor(cursorParam);
    if (!cursor) return sendJson(res, 400, { error: "invalid_cursor" });
    if (cursor.generation > meta.generation) return sendJson(res, 400, { error: "invalid_cursor" });
    if (cursor.generation < meta.generation - 1) return sendJson(res, 410, { error: "cursor_expired" });
    generation = cursor.generation;
    after = { sortKey: cursor.sortKey, id: cursor.id };
  }

  const rows = await store.listPage(generation, after, limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor = rows.length > limit && last
    ? encodeCursor({ generation, sortKey: sortKeyFor(last.title), id: last.id })
    : null;
  return sendJson(res, 200, { items: page.map((record) => toItem(record, base)), nextCursor }, { "Cache-Control": "no-cache" });
}

async function getItem(id: string, res: ServerResponse, store: CatalogStore, base: string): Promise<void> {
  const meta = await store.currentMeta();
  if (!meta) return sendJson(res, 503, { error: "catalog_not_ready" }, { "Retry-After": "60" });
  const record = await store.getBook(meta.generation, id);
  if (!record) return sendJson(res, 404, { error: "not_found" });
  if (record.availability === "withdrawn") return sendJson(res, 410, { error: "withdrawn" });
  return sendJson(res, 200, toItem(record, base), { "Cache-Control": "no-cache" });
}

async function streamContent(
  id: string,
  revision: string,
  req: IncomingMessage,
  res: ServerResponse,
  headOnly: boolean,
  { store, fetcher }: { store: CatalogStore; fetcher: Fetcher },
): Promise<void> {
  const meta = await store.currentMeta();
  if (!meta) return sendJson(res, 503, { error: "catalog_not_ready" }, { "Retry-After": "60" });
  const record = await store.getBook(meta.generation, id);
  if (!record) return sendJson(res, 404, { error: "not_found" });
  if (record.availability === "withdrawn" || record.revision !== revision) {
    return sendJson(res, 410, { error: "revision_unavailable" });
  }

  const etag = `"${record.revision}"`;
  if (ifNoneMatchIncludes(req.headers["if-none-match"], etag)) {
    res.writeHead(304, { ETag: etag, "Cache-Control": "private, max-age=86400" });
    res.end();
    return;
  }

  const span = record.kind === "audio" ? parseByteRange(req.headers.range, record.byteLength) : null;
  if (span === "unsatisfiable") {
    res.writeHead(416, {
      "Content-Range": `bytes */${record.byteLength}`,
      ETag: etag,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=86400",
    });
    res.end();
    return;
  }

  const controller = new AbortController();
  res.on("close", () => controller.abort());
  const opened = await fetcher.openFile(
    new URL(record.canonicalUrl),
    controller.signal,
    span ? `bytes=${span.start}-${span.end}` : undefined,
  );
  if (opened.kind === "gone") return sendJson(res, 410, { error: "withdrawn_at_source" });
  if (opened.kind === "failed") {
    if (!opened.transient) return sendJson(res, 410, { error: "source_unavailable" });
    return sendJson(res, 503, { error: "source_unavailable" }, { "Retry-After": "300" });
  }
  if (opened.kind !== "open") return sendJson(res, 503, { error: "source_unavailable" }, { "Retry-After": "300" });

  const declared = opened.response.headers.get("content-length");
  if (declared === null) {
    await opened.response.body?.cancel();
    return sendJson(res, 503, { error: "source_length_unknown" }, { "Retry-After": "300" });
  }
  if (span) {
    const origin = parseContentRange(opened.response.headers.get("content-range"));
    if (origin && origin.total !== record.byteLength) {
      await opened.response.body?.cancel();
      return sendJson(res, 410, { error: "revision_changed_at_source" });
    }
    const spanLength = span.end - span.start + 1;
    const matches = origin !== null && origin.start === span.start && origin.end === span.end;
    if (opened.response.status !== 206 || !matches || Number(declared) !== spanLength) {
      await opened.response.body?.cancel();
      return sendJson(res, 503, { error: "source_unavailable" }, { "Retry-After": "300" });
    }
  } else if (Number(declared) !== record.byteLength) {
    await opened.response.body?.cancel();
    return sendJson(res, 410, { error: "revision_changed_at_source" });
  }

  const length = span ? span.end - span.start + 1 : record.byteLength;
  const partial = span ? { "Content-Range": `bytes ${span.start}-${span.end}/${record.byteLength}` } : {};
  res.writeHead(span ? 206 : 200, {
    "Content-Type": mediaTypeFor(record.kind),
    "Content-Length": String(length),
    ...partial,
    "Content-Disposition": contentDisposition(record),
    ETag: etag,
    "Accept-Ranges": record.kind === "audio" ? "bytes" : "none",
    "Cache-Control": "private, max-age=86400",
    "X-Content-Type-Options": "nosniff",
  });
  if (headOnly || !opened.response.body) {
    await opened.response.body?.cancel();
    res.end();
    return;
  }
  const upstream = Readable.fromWeb(opened.response.body as Parameters<typeof Readable.fromWeb>[0]);
  upstream.on("error", () => res.destroy());
  upstream.pipe(res);
}

function toItem(record: BookRecord, base: string): BookItem {
  return {
    id: record.id,
    title: record.title,
    author: record.author,
    language: record.language,
    revision: record.revision,
    contentUrl: `${base}/${encodeURIComponent(record.id)}/revisions/${encodeURIComponent(record.revision)}/content`,
    sourcePage: record.sourcePages[0] ?? record.canonicalUrl,
  };
}

function parseLimit(raw: string | null): number | null {
  if (raw === null) return DEFAULT_PAGE_SIZE;
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  if (value < 1 || value > MAX_PAGE_SIZE) return null;
  return value;
}

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify({ g: cursor.generation, k: cursor.sortKey, i: cursor.id })).toString("base64url");
}

export function decodeCursor(raw: string): Cursor | null {
  try {
    const value = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as unknown;
    if (!value || typeof value !== "object") return null;
    const { g, k, i } = value as Record<string, unknown>;
    if (!Number.isSafeInteger(g) || typeof k !== "string" || typeof i !== "string") return null;
    return { generation: g as number, sortKey: k, id: i };
  } catch {
    return null;
  }
}

function ifNoneMatchIncludes(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header.split(",").some((value) => value.trim() === etag || value.trim() === "*");
}

type ByteSpan = { start: number; end: number };

function parseByteRange(header: string | undefined, length: number): ByteSpan | "unsatisfiable" | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "");
  if (!match || (match[1] === "" && match[2] === "")) return null;
  if (match[1] === "") {
    const suffix = Number(match[2]);
    return suffix === 0 ? "unsatisfiable" : { start: Math.max(length - suffix, 0), end: length - 1 };
  }
  const start = Number(match[1]);
  if (match[2] !== "" && Number(match[2]) < start) return null;
  if (start >= length) return "unsatisfiable";
  return { start, end: match[2] === "" ? length - 1 : Math.min(Number(match[2]), length - 1) };
}

function parseContentRange(header: string | null): { start: number; end: number; total: number } | null {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header ?? "");
  return match ? { start: Number(match[1]), end: Number(match[2]), total: Number(match[3]) } : null;
}

function contentDisposition(record: BookRecord): string {
  const name = `${record.title.replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim() || "book"}.${extensionFor(record.kind)}`;
  const ascii = name.replace(/[^\x20-\x7e]/g, "_");
  return `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(payload);
}
