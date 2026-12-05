import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { SourceConfig } from "../sources";

export interface Route {
  status?: number;
  body: string | Buffer;
  contentType?: string;
  etag?: string;
  headers?: Record<string, string>;
}

export interface Hit {
  path: string;
  ifNoneMatch: string | undefined;
}

export function makePdf(text: string): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const content = `BT /F1 24 Tf 72 720 Td (${text.replace(/[()\\]/g, "")}) Tj ET`;
  objects[3] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(out.length);
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

export function makeMp3(frames = 20): Buffer {
  const id3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  return Buffer.concat([id3, ...Array.from({ length: frames }, () => frame)]);
}

export class FixtureSite {
  readonly routes = new Map<string, Route>();
  readonly hits: Hit[] = [];
  private server: Server | null = null;
  port = 0;

  get origin(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  set(path: string, route: Route): void {
    this.routes.set(path, route);
  }

  remove(path: string): void {
    this.routes.delete(path);
  }

  async start(): Promise<void> {
    this.server = createServer((req, res) => this.handle(req, res));
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
    this.port = (this.server!.address() as AddressInfo).port;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = null;
  }

  source(overrides: Partial<SourceConfig> = {}): SourceConfig {
    return {
      seeds: [
        { url: `${this.origin}/eBook-English.htm`, language: "en" },
        { url: `${this.origin}/eBook-Myanmar.htm`, language: "my" },
      ],
      allowedHosts: ["127.0.0.1"],
      canonicalProtocol: "http:",
      canonicalPort: String(this.port),
      canonicalHost: "127.0.0.1",
      navigationPages: new Set(["ebook-english.htm", "ebook-myanmar.htm", "abhidhammainenglish.htm", "audioinenglish.htm", "contact.htm"]),
      nonAuthorLabels: ["Others titles"],
      maxPages: 100,
      maxDepth: 3,
      userAgent: "AppamadaTest/1.0",
      ...overrides,
    };
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    const ifNoneMatch = typeof req.headers["if-none-match"] === "string" ? req.headers["if-none-match"] : undefined;
    this.hits.push({ path, ifNoneMatch });
    const route = this.routes.get(path);
    if (!route) {
      res.writeHead(404, { "Content-Type": "text/html" }).end("<html>missing</html>");
      return;
    }
    if (route.etag && ifNoneMatch === route.etag) {
      res.writeHead(304, { ETag: route.etag }).end();
      return;
    }
    const body = Buffer.from(route.body);
    const common: Record<string, string> = {
      "Content-Type": route.contentType ?? "application/pdf",
      "Accept-Ranges": "bytes",
      ...(route.etag ? { ETag: route.etag } : {}),
      ...route.headers,
    };
    const span = route.status === undefined ? byteSpan(req.headers.range, body.length) : null;
    if (span) {
      res
        .writeHead(206, {
          ...common,
          "Content-Range": `bytes ${span.start}-${span.end}/${body.length}`,
          "Content-Length": String(span.end - span.start + 1),
        })
        .end(body.subarray(span.start, span.end + 1));
      return;
    }
    res.writeHead(route.status ?? 200, { ...common, "Content-Length": String(body.length) }).end(body);
  }
}

function byteSpan(header: string | undefined, length: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!match) return null;
  const [, first, last] = match;
  if (first === "") return { start: Math.max(0, length - Number(last)), end: length - 1 };
  const end = last === "" ? length - 1 : Math.min(Number(last), length - 1);
  return { start: Number(first), end };
}

export function htmlPage(body: string): Route {
  return { body: `<!doctype html><html><head><meta charset="utf-8"></head><body>${body}</body></html>`, contentType: "text/html; charset=utf-8" };
}
