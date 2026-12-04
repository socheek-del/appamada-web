import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".crt": "application/x-x509-ca-cert",
};

export async function serveStatic(req: IncomingMessage, res: ServerResponse, root: string): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  const pathname = decodeSafe(new URL(req.url ?? "/", "http://localhost").pathname);
  if (pathname === null) return notFound(res);

  const rootDir = resolve(root);
  const candidate = resolve(join(rootDir, normalize(pathname === "/" ? "/index.html" : pathname)));
  if (candidate !== rootDir && !candidate.startsWith(rootDir + sep)) return notFound(res);

  const file = await regularFile(candidate);
  if (file) return sendFile(req, res, candidate, file.size, cacheControlFor(pathname));

  const wantsPage = (req.headers.accept ?? "").includes("text/html") && extname(pathname) === "";
  if (wantsPage) {
    const index = join(rootDir, "index.html");
    const indexFile = await regularFile(index);
    if (indexFile) return sendFile(req, res, index, indexFile.size, "no-cache");
  }
  return notFound(res);
}

async function regularFile(path: string): Promise<{ size: number } | null> {
  try {
    const info = await stat(path);
    return info.isFile() ? { size: info.size } : null;
  } catch {
    return null;
  }
}

function sendFile(req: IncomingMessage, res: ServerResponse, path: string, size: number, cacheControl: string): void {
  res.writeHead(200, {
    "Content-Type": CONTENT_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream",
    "Content-Length": String(size),
    "Cache-Control": cacheControl,
    "X-Content-Type-Options": "nosniff",
  });
  if (req.method === "HEAD") return void res.end();
  createReadStream(path).on("error", () => res.destroy()).pipe(res);
}

function cacheControlFor(pathname: string): string {
  if (pathname.startsWith("/assets/")) return "public, max-age=31536000, immutable";
  if (pathname === "/" || pathname.endsWith(".html") || pathname === "/sw.js") return "no-cache";
  return "public, max-age=3600";
}

function notFound(res: ServerResponse): void {
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not found");
}

function decodeSafe(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return null;
  }
}
