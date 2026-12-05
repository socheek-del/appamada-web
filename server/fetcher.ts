import { createHash } from "node:crypto";
import { decodeBody } from "./html";
import type { BookKind, Validators } from "./model";
import { type SourceConfig, isAllowedHost } from "./sources";

export type Outcome =
  | { kind: "html"; url: URL; html: string }
  | { kind: "document"; url: URL }
  | { kind: "probed"; url: URL; fingerprint: string; byteLength: number; validators: Validators }
  | { kind: "open"; url: URL; response: Response }
  | { kind: "notModified"; url: URL }
  | { kind: "unsupported"; url: URL; reason: string }
  | { kind: "gone"; url: URL; status: number }
  | { kind: "failed"; url: URL; reason: string; transient: boolean; retryAfterMs?: number };

export interface FetcherOptions {
  source: SourceConfig;
  concurrency?: number;
  minIntervalMs?: number;
  retries?: number;
  backoffMs?: number;
  pageTimeoutMs?: number;
  assetTimeoutMs?: number;
  maxPageBytes?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

interface Slice {
  kind: "slice";
  url: URL;
  bytes: Buffer;
  total: number;
  validators: Validators;
}

const PROBE_BYTES = 1024;
const MAX_RETRY_AFTER_MS = 120_000;
const PAGE_ACCEPT = "text/html,application/xhtml+xml,application/pdf;q=0.8,*/*;q=0.5";
const ASSET_ACCEPT = "application/pdf,*/*;q=0.5";

class Gate {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await task();
    } finally {
      const next = this.waiters.shift();
      if (next) next();
      else this.active--;
    }
  }

  private acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.waiters.push(resolve));
  }
}

export class Fetcher {
  private readonly source: SourceConfig;
  private readonly gate: Gate;
  private readonly minIntervalMs: number;
  private readonly retries: number;
  private readonly backoffMs: number;
  private readonly pageTimeoutMs: number;
  private readonly assetTimeoutMs: number;
  private readonly maxPageBytes: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly nextSlot = new Map<string, number>();

  constructor(options: FetcherOptions) {
    this.source = options.source;
    this.gate = new Gate(options.concurrency ?? 3);
    this.minIntervalMs = options.minIntervalMs ?? 750;
    this.retries = options.retries ?? 3;
    this.backoffMs = options.backoffMs ?? 1000;
    this.pageTimeoutMs = options.pageTimeoutMs ?? 30_000;
    this.assetTimeoutMs = options.assetTimeoutMs ?? 600_000;
    this.maxPageBytes = options.maxPageBytes ?? 10_000_000;
    this.fetchImpl = options.fetch ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  page(url: URL): Promise<Outcome> {
    return this.withRetries(url, async () => {
      const response = await this.send(url, { accept: PAGE_ACCEPT }, this.pageTimeoutMs);
      return this.readPage(response, url);
    });
  }

  probe(url: URL, validators: Validators | null, fileKind: BookKind): Promise<Outcome> {
    return this.withRetries(url, async () => {
      const head = await this.fetchSlice(url, `bytes=0-${PROBE_BYTES - 1}`, conditionalHeaders(validators));
      if (head.kind !== "slice") return head;
      if (!hasSignature(fileKind, head.bytes)) return { kind: "unsupported", url: head.url, reason: `not ${NAME_OF[fileKind]}` };
      if (fileKind === "audio") return probed(head, null);
      const tail = await this.fetchSlice(url, `bytes=-${PROBE_BYTES}`, {});
      if (tail.kind !== "slice") return tail;
      if (tail.total !== head.total) return failed(head.url, "file changed while probing", true);
      if (!tail.bytes.includes("%%EOF")) return failed(head.url, "PDF has no end-of-file marker", false);
      return probed(head, tail.bytes);
    });
  }

  openFile(url: URL, signal?: AbortSignal, range?: string): Promise<Outcome> {
    return this.withRetries(url, async () => {
      const headers: Record<string, string> = range ? { accept: ASSET_ACCEPT, range } : { accept: ASSET_ACCEPT };
      const response = await this.send(url, headers, this.assetTimeoutMs, signal);
      const failure = await this.failureFor(response, url);
      if (failure) return failure;
      if (!response.body) return failed(url, "empty response", true);
      return { kind: "open", url: responseUrl(response, url), response };
    });
  }

  private async withRetries(url: URL, attempt: () => Promise<Outcome>): Promise<Outcome> {
    for (let tries = 0; ; tries++) {
      const outcome = await this.gate.run(() => attempt().catch((error: unknown) => failed(url, describe(error), true)));
      if (outcome.kind !== "failed" || !outcome.transient || tries >= this.retries) return outcome;
      await this.sleep(outcome.retryAfterMs ?? this.backoffMs * 2 ** tries);
    }
  }

  private async send(url: URL, headers: Record<string, string>, timeoutMs: number, signal?: AbortSignal): Promise<Response> {
    await this.pace(url.hostname);
    const timeout = AbortSignal.timeout(timeoutMs);
    return this.fetchImpl(url, {
      headers: { "user-agent": this.source.userAgent, ...headers },
      redirect: "follow",
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
  }

  private async pace(host: string): Promise<void> {
    const now = Date.now();
    const slot = Math.max(now, this.nextSlot.get(host) ?? 0);
    this.nextSlot.set(host, slot + this.minIntervalMs);
    if (slot > now) await this.sleep(slot - now);
  }

  private async failureFor(response: Response, url: URL): Promise<Outcome | null> {
    const finalUrl = responseUrl(response, url);
    if (!isAllowedHost(finalUrl.hostname, this.source)) {
      await discard(response);
      return failed(finalUrl, "redirected to a host outside the reviewed source", false);
    }
    if (response.status === 404 || response.status === 410) {
      await discard(response);
      return { kind: "gone", url: finalUrl, status: response.status };
    }
    if (response.status === 429 || response.status >= 500) {
      await discard(response);
      return {
        kind: "failed",
        url: finalUrl,
        reason: `HTTP ${response.status}`,
        transient: true,
        retryAfterMs: retryAfterMs(response.headers.get("retry-after")),
      };
    }
    if (!response.ok && response.status !== 304) {
      await discard(response);
      return failed(finalUrl, `HTTP ${response.status}`, false);
    }
    return null;
  }

  private async readPage(response: Response, requested: URL): Promise<Outcome> {
    const url = responseUrl(response, requested);
    const failure = await this.failureFor(response, requested);
    if (failure) return failure;
    if (response.status === 304) {
      await discard(response);
      return { kind: "notModified", url };
    }
    const bytes = await readBounded(response, this.maxPageBytes);
    if (!bytes) return failed(url, "page exceeds size limit", false);
    if (isPdfBytes(bytes)) return { kind: "document", url };
    const contentType = response.headers.get("content-type");
    if (contentType && !/text\/html|application\/xhtml\+xml|text\/plain/i.test(contentType)) {
      return { kind: "unsupported", url, reason: `not a page (${contentType})` };
    }
    return { kind: "html", url, html: decodeBody(bytes, contentType) };
  }

  private async fetchSlice(url: URL, range: string, conditional: Record<string, string>): Promise<Slice | Outcome> {
    const response = await this.send(url, { accept: ASSET_ACCEPT, range, ...conditional }, this.assetTimeoutMs);
    const finalUrl = responseUrl(response, url);
    const failure = await this.failureFor(response, url);
    if (failure) return failure;
    if (response.status === 304) {
      await discard(response);
      return { kind: "notModified", url: finalUrl };
    }
    if (response.status !== 206) {
      await discard(response);
      return failed(finalUrl, "server ignored the byte range request", false);
    }
    const total = totalFromContentRange(response.headers.get("content-range"));
    if (total === null) {
      await discard(response);
      return failed(finalUrl, "missing Content-Range total", false);
    }
    const bytes = await readBounded(response, PROBE_BYTES);
    if (!bytes) return failed(finalUrl, "range response exceeds requested bytes", false);
    return { kind: "slice", url: finalUrl, bytes: Buffer.from(bytes), total, validators: validatorsOf(response) };
  }
}

function failed(url: URL, reason: string, transient: boolean, retryAfterMs?: number): Outcome {
  return { kind: "failed", url, reason, transient, retryAfterMs };
}

function responseUrl(response: Response, requested: URL): URL {
  return response.url ? new URL(response.url) : requested;
}

function validatorsOf(response: Response): Validators {
  return {
    etag: response.headers.get("etag"),
    lastModified: response.headers.get("last-modified"),
  };
}

function conditionalHeaders(validators: Validators | null): Record<string, string> {
  const headers: Record<string, string> = {};
  if (validators?.etag) headers["if-none-match"] = validators.etag;
  if (validators?.lastModified) headers["if-modified-since"] = validators.lastModified;
  return headers;
}

function totalFromContentRange(header: string | null): number | null {
  const match = /^bytes \d+-\d+\/(\d+)$/.exec(header ?? "");
  return match ? Number(match[1]) : null;
}

function isPdfBytes(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.subarray(0, PROBE_BYTES)).includes("%PDF-");
}

const NAME_OF: Record<BookKind, string> = { pdf: "a PDF", audio: "an MP3" };

function hasSignature(fileKind: BookKind, head: Buffer): boolean {
  return fileKind === "pdf" ? head.includes("%PDF-") : isMp3Head(head);
}

function isMp3Head(head: Buffer): boolean {
  if (head.subarray(0, 3).toString("latin1") === "ID3") return true;
  for (let i = 0; i + 1 < head.length; i++) {
    if (head[i] === 0xff && (head[i + 1] & 0xe6) === 0xe2) return true;
  }
  return false;
}

function probed(head: Slice, tail: Buffer | null): Outcome {
  const hash = createHash("sha256")
    .update(`${head.total}\n${head.validators.etag ?? ""}\n${head.validators.lastModified ?? ""}\n`)
    .update(head.bytes);
  if (tail) hash.update(tail);
  return {
    kind: "probed",
    url: head.url,
    fingerprint: hash.digest("hex"),
    byteLength: head.total,
    validators: head.validators,
  };
}

async function readBounded(response: Response, limit: number): Promise<Uint8Array | null> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

function retryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  const date = Date.parse(header);
  if (Number.isNaN(date)) return undefined;
  return Math.min(Math.max(date - Date.now(), 0), MAX_RETRY_AFTER_MS);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
