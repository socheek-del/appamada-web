import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtemp } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { encodeCursor } from "./api";
import { createAppHandler } from "./app";
import type { BookKind, BookRecord } from "./model";
import { sortKeyFor } from "./model";
import { runIndex } from "./indexer";
import { MemoryStore } from "./store";
import { audioSourceFor, fetcherFor, pdfRoute, withCatalogSite } from "./testing/catalog-fixture";
import { makeMp3, makePdf, type FixtureSite } from "./testing/fixture-site";

interface Running {
  origin: string;
  close(): Promise<void>;
}

async function serve(store: MemoryStore, site: FixtureSite, audio: MemoryStore = new MemoryStore()): Promise<Running> {
  const distDir = await mkdtemp(join(tmpdir(), "appamada-dist-"));
  const source = site.source();
  const handler = createAppHandler({ books: store, audio, fetcher: fetcherFor(source), distDir });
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

async function publish(site: FixtureSite, store: MemoryStore, kind: BookKind = "pdf"): Promise<void> {
  const source = kind === "audio" ? audioSourceFor(site) : site.source();
  const result = await runIndex({ store, source, kind, fetcher: fetcherFor(source), reportDir: null });
  assert.equal(result.published, true);
}

async function getJson(url: string): Promise<{ status: number; body: any; headers: Headers }> {
  const response = await fetch(url);
  return { status: response.status, body: await response.json(), headers: response.headers };
}

async function allBooks(origin: string, limit = 2, catalog: "books" | "audio" = "books"): Promise<Array<{ id: string; title: string; contentUrl: string }>> {
  const items: Array<{ id: string; title: string; contentUrl: string }> = [];
  let cursor: string | null = null;
  do {
    const query = `limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const page = await getJson(`${origin}/v1/${catalog}?${query}`);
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

  it("ignores Range on PDFs and keeps them non-seekable", async () => {
    await withCatalogSite(async (site) => {
      const store = new MemoryStore();
      await publish(site, store);
      const sample = bookFor(await store.readGeneration(1), "/File/Sample%20Book.pdf");
      const running = await serve(store, site);
      try {
        const response = await fetch(`${running.origin}/v1/books/${encodeURIComponent(sample.id)}/revisions/${sample.revision}/content`, {
          headers: { Range: "bytes=0-9" },
        });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("accept-ranges"), "none");
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), makePdf("sample"));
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

describe("catalog API audio", () => {
  it("lists MP3 files at /v1/audio with no kind field and keeps them out of /v1/books", async () => {
    await withCatalogSite(async (site) => {
      const books = new MemoryStore();
      await publish(site, books);
      const audio = new MemoryStore();
      await publish(site, audio, "audio");
      const talk = bookFor(await audio.readGeneration(1), "/MP3Library/Dhamma-Talk-1.mp3");
      assert.equal((await audio.readGeneration(1)).length, 2);
      assert.equal(talk.kind, "audio");
      assert.equal((await books.readGeneration(1)).some((book) => book.kind === "audio"), false);

      const running = await serve(books, site, audio);
      try {
        const talks = await allBooks(running.origin, 1, "audio");
        assert.deepEqual(talks.map((item) => item.title).sort(), ["Dhamma Talk One", "Dhamma Talk Two"]);
        const item = talks.find((entry) => entry.id === talk.id);
        assert.ok(item);
        assert.equal(item.contentUrl, `/v1/audio/${encodeURIComponent(talk.id)}/revisions/${talk.revision}/content`);
        assert.equal("kind" in item, false);

        const booksOnly = await allBooks(running.origin, 100, "books");
        assert.equal(booksOnly.length, 7);
        assert.equal(booksOnly.some((entry) => entry.id === talk.id), false);

        const misfiled = await getJson(`${running.origin}/v1/books/${encodeURIComponent(talk.id)}`);
        assert.equal(misfiled.status, 404);

        const detail = await getJson(`${running.origin}/v1/audio/${encodeURIComponent(talk.id)}`);
        assert.equal(detail.status, 200);
        assert.equal(detail.body.title, "Dhamma Talk One");
        assert.equal("kind" in detail.body, false);
      } finally {
        await running.close();
      }
    }, { audio: true });
  });

  it("answers 503 on /v1/audio until the audio index publishes, even when books are live", async () => {
    await withCatalogSite(async (site) => {
      const books = new MemoryStore();
      await publish(site, books);
      const running = await serve(books, site, new MemoryStore());
      try {
        const audio = await fetch(`${running.origin}/v1/audio`);
        assert.equal(audio.status, 503);
        const booksPage = await fetch(`${running.origin}/v1/books`);
        assert.equal(booksPage.status, 200);
      } finally {
        await running.close();
      }
    }, { audio: true });
  });

  it("serves MP3 content from /v1/audio with audio/mpeg, byte ranges, and 416 for unsatisfiable ranges", async () => {
    await withCatalogSite(async (site) => {
      const audio = new MemoryStore();
      await publish(site, audio, "audio");
      const talk = bookFor(await audio.readGeneration(1), "/MP3Library/Dhamma-Talk-1.mp3");
      const path = `/v1/audio/${encodeURIComponent(talk.id)}/revisions/${talk.revision}/content`;
      const mp3 = makeMp3(20);
      const running = await serve(new MemoryStore(), site, audio);
      try {
        const full = await fetch(running.origin + path);
        assert.equal(full.status, 200);
        assert.equal(full.headers.get("content-type"), "audio/mpeg");
        assert.equal(full.headers.get("accept-ranges"), "bytes");
        assert.match(full.headers.get("content-disposition") ?? "", /filename\*=UTF-8''Dhamma%20Talk%20One\.mp3/);
        assert.deepEqual(Buffer.from(await full.arrayBuffer()), mp3);

        const head = await fetch(running.origin + path, { headers: { Range: "bytes=0-9" } });
        assert.equal(head.status, 206);
        assert.equal(head.headers.get("content-range"), `bytes 0-9/${mp3.length}`);
        assert.equal(head.headers.get("content-length"), "10");
        assert.deepEqual(Buffer.from(await head.arrayBuffer()), mp3.subarray(0, 10));

        const suffix = await fetch(running.origin + path, { headers: { Range: "bytes=-4" } });
        assert.equal(suffix.status, 206);
        assert.equal(suffix.headers.get("content-range"), `bytes ${mp3.length - 4}-${mp3.length - 1}/${mp3.length}`);
        assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), mp3.subarray(mp3.length - 4));

        const open = await fetch(running.origin + path, { headers: { Range: "bytes=100-" } });
        assert.equal(open.status, 206);
        assert.deepEqual(Buffer.from(await open.arrayBuffer()), mp3.subarray(100));

        const unsatisfiable = await fetch(running.origin + path, { headers: { Range: `bytes=${mp3.length}-` } });
        assert.equal(unsatisfiable.status, 416);
        assert.equal(unsatisfiable.headers.get("content-range"), `bytes */${mp3.length}`);
      } finally {
        await running.close();
      }
    }, { audio: true });
  });

  it("answers 503 when the origin ignores a range and 410 when the MP3 changed length", async () => {
    await withCatalogSite(async (site) => {
      const audio = new MemoryStore();
      await publish(site, audio, "audio");
      const talk = bookFor(await audio.readGeneration(1), "/MP3Library/Dhamma-Talk-1.mp3");
      const path = `/v1/audio/${encodeURIComponent(talk.id)}/revisions/${talk.revision}/content`;
      const running = await serve(new MemoryStore(), site, audio);
      try {
        site.set("/MP3Library/Dhamma-Talk-1.mp3", { body: makeMp3(20), contentType: "audio/mpeg", etag: '"talk-1"', status: 200 });
        const ignored = await fetch(running.origin + path, { headers: { Range: "bytes=0-9" } });
        assert.equal(ignored.status, 503);

        site.set("/MP3Library/Dhamma-Talk-1.mp3", { body: makeMp3(5), contentType: "audio/mpeg", etag: '"talk-1b"' });
        const changed = await fetch(running.origin + path, { headers: { Range: "bytes=0-9" } });
        assert.equal(changed.status, 410);
        assert.equal(((await changed.json()) as { error: string }).error, "revision_changed_at_source");
      } finally {
        await running.close();
      }
    }, { audio: true });
  });
});
