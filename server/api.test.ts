import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtemp } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { encodeCursor } from "./api";
import { createAppHandler } from "./app";
import type { BookRecord } from "./model";
import { sortKeyFor } from "./model";
import { runIndex } from "./indexer";
import { MemoryStore } from "./store";
import { fetcherFor, pdfRoute, withCatalogSite } from "./testing/catalog-fixture";
import { makePdf, type FixtureSite } from "./testing/fixture-site";

interface Running {
  origin: string;
  close(): Promise<void>;
}

async function serve(store: MemoryStore, site: FixtureSite): Promise<Running> {
  const distDir = await mkdtemp(join(tmpdir(), "appamada-dist-"));
  const source = site.source();
  const handler = createAppHandler({ store, fetcher: fetcherFor(source), distDir });
  const server: Server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

async function publish(site: FixtureSite, store: MemoryStore): Promise<void> {
  const source = site.source();
  const result = await runIndex({ store, source, fetcher: fetcherFor(source), reportDir: null });
  assert.equal(result.published, true);
}

async function getJson(url: string): Promise<{ status: number; body: any; headers: Headers }> {
  const response = await fetch(url);
  return { status: response.status, body: await response.json(), headers: response.headers };
}

async function allBooks(origin: string, limit = 2): Promise<Array<{ id: string; title: string; contentUrl: string }>> {
  const items: Array<{ id: string; title: string; contentUrl: string }> = [];
  let cursor: string | null = null;
  do {
    const query = `limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const page = await getJson(`${origin}/v1/books?${query}`);
    assert.equal(page.status, 200);
    items.push(...page.body.items);
    cursor = page.body.nextCursor;
  } while (cursor);
  return items;
}

function bookFor(books: BookRecord[], suffix: string): BookRecord {
  const found = books.find((book) => book.canonicalUrl.endsWith(suffix));
  assert.ok(found, `no book for ${suffix}`);
  return found;
}

describe("catalog API", () => {
  it("returns 503 until the first publication", async () => {
    await withCatalogSite(async (site) => {
      const running = await serve(new MemoryStore(), site);
      try {
        const response = await fetch(`${running.origin}/v1/books`);
        assert.equal(response.status, 503);
        assert.equal(response.headers.get("retry-after"), "60");
      } finally {
        await running.close();
      }
    });
  });

  it("lists every book once in title order across pages", async () => {
    await withCatalogSite(async (site) => {
      const store = new MemoryStore();
      await publish(site, store);
      const running = await serve(store, site);
      try {
        const items = await allBooks(running.origin, 2);
        const expected = (await store.readGeneration(1)).map((book) => book.id).sort();
        assert.equal(new Set(items.map((item) => item.id)).size, items.length);
        assert.deepEqual(items.map((item) => item.id).sort(), expected);

        const keys = items.map((item) => Buffer.from(sortKeyFor(item.title)));
        for (let i = 1; i < keys.length; i++) assert.ok(Buffer.compare(keys[i - 1], keys[i]) <= 0);
      } finally {
        await running.close();
      }
    });
  });

  it("rejects invalid limits and cursors", async () => {
    await withCatalogSite(async (site) => {
      const store = new MemoryStore();
      await publish(site, store);
      const running = await serve(store, site);
      try {
        for (const limit of ["0", "101", "abc", ""]) {
          const response = await getJson(`${running.origin}/v1/books?limit=${limit}`);
          assert.equal(response.status, 400, `limit=${limit}`);
          assert.equal(response.body.error, "invalid_limit");
        }
        const garbage = await getJson(`${running.origin}/v1/books?cursor=not-a-cursor`);
        assert.equal(garbage.status, 400);
        assert.equal(garbage.body.error, "invalid_cursor");
        const future = encodeCursor({ generation: 99, sortKey: "a", id: "b" });
        const ahead = await getJson(`${running.origin}/v1/books?cursor=${future}`);
        assert.equal(ahead.status, 400);
      } finally {
        await running.close();
      }
    });
  });

  it("keeps a cursor valid across one publication and expires it after two", async () => {
    await withCatalogSite(async (site) => {
      const store = new MemoryStore();
      await publish(site, store);
      const running = await serve(store, site);
      try {
        const first = await getJson(`${running.origin}/v1/books?limit=2`);
        const cursor = first.body.nextCursor as string;
        assert.ok(cursor);

        await publish(site, store);
        const resumed = await getJson(`${running.origin}/v1/books?limit=2&cursor=${encodeURIComponent(cursor)}`);
        assert.equal(resumed.status, 200);
        const everything = await allBooks(running.origin, 2);
        assert.deepEqual(resumed.body.items.map((item: { id: string }) => item.id), everything.slice(2, 4).map((item) => item.id));

        await publish(site, store);
        const expired = await getJson(`${running.origin}/v1/books?limit=2&cursor=${encodeURIComponent(cursor)}`);
        assert.equal(expired.status, 410);
        assert.equal(expired.body.error, "cursor_expired");
      } finally {
        await running.close();
      }
    });
  });

  it("returns book detail, 404 for unknown IDs, and 410 once withdrawn", async () => {
    await withCatalogSite(async (site) => {
      const store = new MemoryStore();
      await publish(site, store);
      const books = await store.readGeneration(1);
      const sample = bookFor(books, "/File/Sample%20Book.pdf");
      const running = await serve(store, site);
      try {
        const detail = await getJson(`${running.origin}/v1/books/${encodeURIComponent(sample.id)}`);
        assert.equal(detail.status, 200);
        assert.equal(detail.body.title, "Sample & Book");
        assert.equal(detail.body.author, "Ajahn Sample");
        assert.equal(detail.body.contentUrl, `/v1/books/${encodeURIComponent(sample.id)}/revisions/${sample.revision}/content`);

        const unknown = await getJson(`${running.origin}/v1/books/bk_0000000000000000`);
        assert.equal(unknown.status, 404);

        site.set("/File/misc.pdf", { body: "gone", contentType: "text/plain", status: 404 });
        await publish(site, store);
        await publish(site, store);
        const misc = bookFor(await store.readGeneration(3), "/File/misc.pdf");
        const withdrawn = await getJson(`${running.origin}/v1/books/${encodeURIComponent(misc.id)}`);
        assert.equal(withdrawn.status, 410);
        const listed = await allBooks(running.origin, 10);
        assert.equal(listed.some((item) => item.id === misc.id), false);
      } finally {
        await running.close();
      }
    });
  });

  it("streams the pinned revision with validators and a sanitized filename", async () => {
    await withCatalogSite(async (site) => {
      const store = new MemoryStore();
      await publish(site, store);
      const sample = bookFor(await store.readGeneration(1), "/File/Sample%20Book.pdf");
      const running = await serve(store, site);
      try {
        const response = await fetch(`${running.origin}/v1/books/${encodeURIComponent(sample.id)}/revisions/${sample.revision}/content`);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("content-type"), "application/pdf");
        assert.equal(response.headers.get("content-length"), String(sample.byteLength));
        assert.equal(response.headers.get("etag"), `"${sample.revision}"`);
        assert.equal(response.headers.get("accept-ranges"), "none");
        assert.match(response.headers.get("content-disposition") ?? "", /filename\*=UTF-8''Sample%20%26%20Book\.pdf/);
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), makePdf("sample"));
      } finally {
        await running.close();
      }
    });
  });

  it("answers conditional, HEAD, and mismatched-revision requests", async () => {
    await withCatalogSite(async (site) => {
      const store = new MemoryStore();
      await publish(site, store);
      const sample = bookFor(await store.readGeneration(1), "/File/Sample%20Book.pdf");
      const base = `/v1/books/${encodeURIComponent(sample.id)}/revisions`;
      const running = await serve(store, site);
      try {
        const notModified = await fetch(`${running.origin}${base}/${sample.revision}/content`, {
          headers: { "If-None-Match": `"${sample.revision}"` },
        });
        assert.equal(notModified.status, 304);

        const head = await fetch(`${running.origin}${base}/${sample.revision}/content`, { method: "HEAD" });
        assert.equal(head.status, 200);
        assert.equal(head.headers.get("content-length"), String(sample.byteLength));

        const mismatch = await getJson(`${running.origin}${base}/rdeadbeefdeadbeef/content`);
        assert.equal(mismatch.status, 410);
        assert.equal(mismatch.body.error, "revision_unavailable");
      } finally {
        await running.close();
      }
    });
  });

  it("reports 503 for transient upstream failures and 410 when the source length changed", async () => {
    await withCatalogSite(async (site) => {
      const store = new MemoryStore();
      await publish(site, store);
      const sample = bookFor(await store.readGeneration(1), "/File/Sample%20Book.pdf");
      const path = `/v1/books/${encodeURIComponent(sample.id)}/revisions/${sample.revision}/content`;
      const running = await serve(store, site);
      try {
        site.set("/File/Sample%20Book.pdf", { body: "unavailable", contentType: "text/plain", status: 503 });
        const unavailable = await fetch(running.origin + path);
        assert.equal(unavailable.status, 503);
        assert.equal(unavailable.headers.get("retry-after"), "300");

        site.set("/File/Sample%20Book.pdf", pdfRoute("sample with a different length", '"changed"'));
        const changed = await fetch(running.origin + path);
        assert.equal(changed.status, 410);
        assert.equal(((await changed.json()) as { error: string }).error, "revision_changed_at_source");
      } finally {
        await running.close();
      }
    });
  });

  it("stops serving content for a withdrawn book", async () => {
    await withCatalogSite(async (site) => {
      const store = new MemoryStore();
      await publish(site, store);
      const misc = bookFor(await store.readGeneration(1), "/File/misc.pdf");
      site.set("/File/misc.pdf", { body: "gone", contentType: "text/plain", status: 404 });
      await publish(site, store);
      await publish(site, store);
      const running = await serve(store, site);
      try {
        const response = await getJson(`${running.origin}/v1/books/${encodeURIComponent(misc.id)}/revisions/${misc.revision}/content`);
        assert.equal(response.status, 410);
      } finally {
        await running.close();
      }
    });
  });

  it("returns JSON 404 for unknown API paths", async () => {
    await withCatalogSite(async (site) => {
      const store = new MemoryStore();
      const running = await serve(store, site);
      try {
        const response = await getJson(`${running.origin}/v1/nope`);
        assert.equal(response.status, 404);
        assert.equal(response.body.error, "not_found");
      } finally {
        await running.close();
      }
    });
  });
});
