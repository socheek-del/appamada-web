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
  return Buffer.from(`%PDF-1.4\n%fixture\n${text}\n%%EOF\n`);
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
      navigationPages: new Set(["ebook-english.htm", "ebook-myanmar.htm", "abhidhammainenglish.htm", "contact.htm"]),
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
    const headers: Record<string, string> = {
      "Content-Type": route.contentType ?? "application/pdf",
      "Content-Length": String(Buffer.byteLength(route.body)),
      ...(route.etag ? { ETag: route.etag } : {}),
      ...route.headers,
    };
    res.writeHead(route.status ?? 200, headers).end(route.body);
  }
}

export function htmlPage(body: string): Route {
  return { body: `<!doctype html><html><head><meta charset="utf-8"></head><body>${body}</body></html>`, contentType: "text/html; charset=utf-8" };
}
