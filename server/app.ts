import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { type ApiOptions, handleApi } from "./api";
import { serveStatic } from "./static";

export interface AppOptions extends ApiOptions {
  distDir: string;
  caFile?: string;
}

export function createAppHandler(options: AppOptions) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    if (pathname === "/v1" || pathname.startsWith("/v1/")) return handleApi(req, res, options);
    if (options.caFile && pathname === "/tls/ca.crt") return sendCa(options.caFile, res);
    return serveStatic(req, res, options.distDir);
  };
}

async function sendCa(caFile: string, res: ServerResponse): Promise<void> {
  try {
    const info = await stat(caFile);
    res.writeHead(200, {
      "Content-Type": "application/x-x509-ca-cert",
      "Content-Length": String(info.size),
      "Content-Disposition": 'attachment; filename="appamada-local-ca.crt"',
      "Cache-Control": "no-cache",
    });
    createReadStream(caFile).pipe(res);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
  }
}
