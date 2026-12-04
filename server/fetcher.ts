import { createHash } from "node:crypto";
import { decodeBody } from "./html";
import { type SourceConfig, isAllowedHost } from "./sources";

export interface Validators {
  etag: string | null;
  lastModified: string | null;
}

export type Outcome =
  | { kind: "html"; url: URL; html: string }
  | { kind: "pdf"; url: URL; digest: string; byteLength: number; validators: Validators }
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

const PDF_HEAD_BYTES = 1024;
const PDF_TAIL_BYTES = 1024;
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

  asset(url: URL, validators: Validators | null): Promise<Outcome> {
    return this.withRetries(url, async () => {
      const headers: Record<string, string> = { accept: ASSET_ACCEPT };
      if (validators?.etag) headers["if-none-match"] = validators.etag;
      if (validators?.lastModified) headers["if-modified-since"] = validators.lastModified;
      const response = await this.send(url, headers, this.assetTimeoutMs);
      return this.readAsset(response, url);
    });
  }

  openPdf(url: URL, signal?: AbortSignal): Promise<Outcome> {
    return this.withRetries(url, async () => {
      const response = await this.send(url, { accept: ASSET_ACCEPT }, this.assetTimeoutMs, signal);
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
    if (isPdfBytes(bytes)) return pdfFromBytes(url, bytes, validatorsOf(response));
    const contentType = response.headers.get("content-type");
    if (contentType && !/text\/html|application\/xhtml\+xml|text\/plain/i.test(contentType)) {
      return { kind: "unsupported", url, reason: `not a page (${contentType})` };
    }
    return { kind: "html", url, html: decodeBody(bytes, contentType) };
  }

  private async readAsset(response: Response, requested: URL): Promise<Outcome> {
    const url = responseUrl(response, requested);
    const failure = await this.failureFor(response, requested);
    if (failure) return failure;
    if (response.status === 304) {
      await discard(response);
      return { kind: "notModified", url };
    }
    if (!response.body) return failed(url, "empty response", true);
    return streamPdf(response, url);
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

function isPdfBytes(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.subarray(0, PDF_HEAD_BYTES)).includes("%PDF-");
}

function pdfFromBytes(url: URL, bytes: Uint8Array, validators: Validators): Outcome {
  if (!Buffer.from(bytes.subarray(-PDF_TAIL_BYTES)).includes("%%EOF")) {
    return failed(url, "PDF has no end-of-file marker", false);
  }
  return {
    kind: "pdf",
    url,
    digest: createHash("sha256").update(bytes).digest("hex"),
    byteLength: bytes.byteLength,
    validators,
  };
}

async function streamPdf(response: Response, url: URL): Promise<Outcome> {
  const reader = response.body!.getReader();
  const hash = createHash("sha256");
  let byteLength = 0;
  let head = Buffer.alloc(0);
  let tail = Buffer.alloc(0);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      if (head.length < PDF_HEAD_BYTES) head = Buffer.concat([head, chunk]).subarray(0, PDF_HEAD_BYTES);
      tail = Buffer.concat([tail, chunk]).subarray(-PDF_TAIL_BYTES);
      hash.update(chunk);
      byteLength += chunk.length;
    }
  } catch (error) {
    return failed(url, `download interrupted: ${describe(error)}`, true);
  }
  const declared = response.headers.get("content-length");
  if (declared !== null && Number(declared) !== byteLength) {
    return failed(url, `truncated download: expected ${declared} bytes, received ${byteLength}`, true);
  }
  if (!head.includes("%PDF-")) return { kind: "unsupported", url, reason: "not a PDF" };
  if (!tail.includes("%%EOF")) return failed(url, "PDF has no end-of-file marker", false);
  return {
    kind: "pdf",
    url,
    digest: hash.digest("hex"),
    byteLength,
    validators: validatorsOf(response),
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
