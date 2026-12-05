import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { createAppHandler } from "./app";
import { MemoryStore } from "./store";
import { fetcherFor } from "./testing/catalog-fixture";
import { DHAMMA_SOURCE } from "./sources";

async function fixtureRoot(): Promise<{ root: string; parent: string }> {
  const parent = await mkdtemp(join(tmpdir(), "appamada-static-"));
  const root = join(parent, "dist");
  await mkdir(join(root, "assets"), { recursive: true });
  await writeFile(join(root, "index.html"), "<!doctype html><title>app</title>");
  await writeFile(join(root, "assets", "app.js"), "console.log(1)");
  await writeFile(join(parent, "secret.txt"), "do not serve");
  return { root, parent };
}

async function run<T>(options: { distDir: string; caFile?: string }, body: (origin: string) => Promise<T>): Promise<T> {
  const handler = createAppHandler({ books: new MemoryStore(), audio: new MemoryStore(), fetcher: fetcherFor(DHAMMA_SOURCE), ...options });
  const server: Server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    return await body(origin);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("static serving", () => {
  it("serves hashed assets as immutable and the shell without caching", async () => {
    const { root } = await fixtureRoot();
    await run({ distDir: root }, async (origin) => {
      const asset = await fetch(`${origin}/assets/app.js`);
      assert.equal(asset.status, 200);
      assert.match(asset.headers.get("cache-control") ?? "", /immutable/);
      const shell = await fetch(`${origin}/`, { headers: { Accept: "text/html" } });
      assert.equal(shell.headers.get("cache-control"), "no-cache");
    });
  });

  it("serves the shell at the root for any Accept header", async () => {
    const { root } = await fixtureRoot();
    await run({ distDir: root }, async (origin) => {
      const response = await fetch(`${origin}/`);
      assert.equal(response.status, 200);
      assert.match(await response.text(), /<title>app<\/title>/);
    });
  });

  it("falls back to the app shell for client routes only", async () => {
    const { root } = await fixtureRoot();
    await run({ distDir: root }, async (origin) => {
      const route = await fetch(`${origin}/books/bk_1`, { headers: { Accept: "text/html" } });
      assert.equal(route.status, 200);
      assert.match(await route.text(), /<title>app<\/title>/);
      const missingScript = await fetch(`${origin}/missing.js`, { headers: { Accept: "text/html" } });
      assert.equal(missingScript.status, 404);
    });
  });

  it("does not serve files outside the dist directory", async () => {
    const { root } = await fixtureRoot();
    await run({ distDir: root }, async (origin) => {
      const response = await fetch(`${origin}/..%2fsecret.txt`);
      assert.equal(response.status, 404);
      assert.equal(await response.text(), "Not found");
    });
  });

  it("rejects methods other than GET and HEAD", async () => {
    const { root } = await fixtureRoot();
    await run({ distDir: root }, async (origin) => {
      const response = await fetch(`${origin}/assets/app.js`, { method: "POST", body: "x" });
      assert.equal(response.status, 405);
    });
  });
});

describe("CA download", () => {
  it("serves the local CA as an attachment on its own path", async () => {
    const { root, parent } = await fixtureRoot();
    const caFile = join(parent, "ca.crt");
    await writeFile(caFile, "-----BEGIN CERTIFICATE-----\nfixture\n-----END CERTIFICATE-----\n");
    await run({ distDir: root, caFile }, async (origin) => {
      const response = await fetch(`${origin}/tls/ca.crt`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), "application/x-x509-ca-cert");
      assert.match(response.headers.get("content-disposition") ?? "", /attachment; filename="appamada-local-ca\.crt"/);
      assert.match(await response.text(), /BEGIN CERTIFICATE/);
    });
  });

  it("does not expose the CA path when no CA file is configured", async () => {
    const { root } = await fixtureRoot();
    await run({ distDir: root }, async (origin) => {
      const response = await fetch(`${origin}/tls/ca.crt`);
      assert.equal(response.status, 404);
    });
  });
});
