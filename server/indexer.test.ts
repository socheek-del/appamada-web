import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { BookRecord } from "./model";
import { runIndex } from "./indexer";
import { fetcherFor, pdfRoute, withCatalogSite } from "./testing/catalog-fixture";
import { MemoryStore } from "./store";
import type { SourceConfig } from "./sources";

function indexOnce(store: MemoryStore, source: SourceConfig, reportDir: string | null = null) {
  return runIndex({ store, source, fetcher: fetcherFor(source), reportDir });
}

function byUrlSuffix(books: BookRecord[], suffix: string): BookRecord {
  const found = books.find((book) => book.canonicalUrl.endsWith(suffix));
  assert.ok(found, `no book for ${suffix}`);
  return found;
}

describe("runIndex first scan", () => {
  it("publishes one book per distinct PDF URL with metadata from the page that lists it", async () => {
    await withCatalogSite(async (site) => {
      const source = site.source();
      const store = new MemoryStore();
      const result = await indexOnce(store, source);
      assert.equal(result.published, true);
      assert.equal(result.generation, 1);

      const books = await store.readGeneration(1);
      assert.equal(books.length, 7);

      const one = byUrlSuffix(books, "/File/one.pdf");
      assert.equal(one.title, "The Dhamma & Path");

      const sample = byUrlSuffix(books, "/File/Sample%20Book.pdf");
      assert.equal(sample.title, "Sample & Book");
      assert.equal(sample.author, "Ajahn Sample");
      assert.equal(sample.language, "en");

      const misc = byUrlSuffix(books, "/File/misc.pdf");
      assert.equal(misc.author, null);

      const myanmar = byUrlSuffix(books, "/File/myanmar-sample.pdf");
      assert.equal(myanmar.title, "မြန်မာ ကျမ်း");
      assert.equal(myanmar.language, "my");

      const extensionless = byUrlSuffix(books, "/File/extless");
      assert.equal(extensionless.title, "Extensionless");
    });
  });

  it("keeps identical content at different URLs as separate books", async () => {
    await withCatalogSite(async (site) => {
      const store = new MemoryStore();
      await indexOnce(store, site.source());
      const books = await store.readGeneration(1);
      const one = byUrlSuffix(books, "/File/one.pdf");
      const duplicate = byUrlSuffix(books, "/File/dup-of-one.pdf");
      assert.notEqual(duplicate.id, one.id);
      assert.equal(duplicate.title, "The Dhamma & Path");
    });
  });

  it("records mislabeled and offsite PDFs as unresolved without publishing them", async () => {
    await withCatalogSite(async (site) => {
      const source = site.source();
      const store = new MemoryStore();
      const result = await indexOnce(store, source);
      const unresolved = result.report.issues.filter((issue) => issue.kind === "unresolved");
      assert.ok(unresolved.some((issue) => issue.url.endsWith("/File/mislabeled.pdf")));
      assert.ok(unresolved.some((issue) => issue.url === "http://offsite.example/x.pdf"));
      const books = await store.readGeneration(1);
      assert.equal(books.some((book) => book.canonicalUrl.endsWith("mislabeled.pdf")), false);
      assert.equal(result.report.skippedByExtension.jpg, 1);
      assert.equal(result.report.offsiteLinks, 1);
    });
  });

  it("writes a report alongside the published generation", async () => {
    await withCatalogSite(async (site) => {
      const source = site.source();
      const reportDir = await mkdtemp(join(tmpdir(), "appamada-report-"));
      const store = new MemoryStore();
      const result = await indexOnce(store, source, reportDir);
      assert.ok(result.reportPath?.endsWith(".json"));
      const latest = JSON.parse(await readFile(join(reportDir, "latest.json"), "utf8"));
      assert.equal(latest.status, "published");
      assert.equal(latest.generation, 1);
      assert.equal(latest.books.created, 7);
    });
  });
});

describe("runIndex audio", () => {
  it("publishes MP3 files beside PDFs, tags each record with its kind, and skips other media", async () => {
    await withCatalogSite(async (site) => {
      const store = new MemoryStore();
      const result = await indexOnce(store, site.source());
      assert.equal(result.published, true);

      const books = await store.readGeneration(1);
      assert.equal(books.length, 9);
      assert.equal(result.report.books.byKind.pdf, 7);
      assert.equal(result.report.books.byKind.audio, 2);
      assert.equal(byUrlSuffix(books, "/MP3Library/Dhamma-Talk-1.mp3").kind, "audio");
      assert.equal(byUrlSuffix(books, "/File/one.pdf").kind, "pdf");
      assert.equal(result.report.skippedByExtension.wma, 1);

      const unresolved = result.report.issues.filter((issue) => issue.kind === "unresolved");
      assert.ok(unresolved.some((issue) => issue.url.endsWith("/MP3Library/mislabeled.mp3")));
      assert.equal(books.some((book) => book.canonicalUrl.endsWith("mislabeled.mp3")), false);
    }, { audio: true });
  });

  it("revalidates unchanged MP3s with conditional requests and keeps their identities", async () => {
    await withCatalogSite(async (site) => {
      const source = site.source();
      const store = new MemoryStore();
      await indexOnce(store, source);
      const before = byUrlSuffix(await store.readGeneration(1), "/MP3Library/Dhamma-Talk-1.mp3");

      site.hits.length = 0;
      const second = await indexOnce(store, source);
      const talkHit = site.hits.find((hit) => hit.path === "/MP3Library/Dhamma-Talk-1.mp3");
      assert.equal(talkHit?.ifNoneMatch, '"talk-1"');
      assert.equal(second.report.books.unchanged, 9);
      assert.equal(byUrlSuffix(await store.readGeneration(2), "/MP3Library/Dhamma-Talk-1.mp3").id, before.id);
    }, { audio: true });
  });
});

describe("runIndex rescans", () => {
  it("revalidates unchanged PDFs with conditional requests and keeps identities", async () => {
    await withCatalogSite(async (site) => {
      const source = site.source();
      const store = new MemoryStore();
      await indexOnce(store, source);
      const before = (await store.readGeneration(1)).map((book) => book.id).sort();

      site.hits.length = 0;
      const second = await indexOnce(store, source);
      const oneHit = site.hits.find((hit) => hit.path === "/File/one.pdf");
      assert.equal(oneHit?.ifNoneMatch, '"one-1"');
      assert.equal(second.report.books.unchanged, 7);
      assert.equal(second.report.books.created, 0);

      const after = (await store.readGeneration(2)).map((book) => book.id).sort();
      assert.deepEqual(after, before);
    });
  });

  it("keeps the ID and advances the revision when a PDF's bytes change at its URL", async () => {
    await withCatalogSite(async (site) => {
      const source = site.source();
      const store = new MemoryStore();
      await indexOnce(store, source);
      const before = byUrlSuffix(await store.readGeneration(1), "/File/Sample%20Book.pdf");

      site.set("/File/Sample%20Book.pdf", pdfRoute("sample revised with more text", '"sample-2"'));
      const result = await indexOnce(store, source);
      assert.equal(result.report.books.revised, 1);
      const after = byUrlSuffix(await store.readGeneration(2), "/File/Sample%20Book.pdf");
      assert.equal(after.id, before.id);
      assert.notEqual(after.revision, before.revision);
    });
  });

  it("marks a removed book missing, withdraws it after two scans, and restores it on return", async () => {
    await withCatalogSite(async (site) => {
      const source = site.source();
      const store = new MemoryStore();
      await indexOnce(store, source);
      const original = byUrlSuffix(await store.readGeneration(1), "/File/misc.pdf");

      site.set("/File/misc.pdf", { body: "gone", contentType: "text/plain", status: 404 });
      await indexOnce(store, source);
      const missing = byUrlSuffix(await store.readGeneration(2), "/File/misc.pdf");
      assert.equal(missing.availability, "missing");

      await indexOnce(store, source);
      const withdrawn = byUrlSuffix(await store.readGeneration(3), "/File/misc.pdf");
      assert.equal(withdrawn.availability, "withdrawn");

      site.set("/File/misc.pdf", pdfRoute("misc", '"misc-1"'));
      const result = await indexOnce(store, source);
      const restored = byUrlSuffix(await store.readGeneration(4), "/File/misc.pdf");
      assert.equal(restored.availability, "available");
      assert.equal(restored.id, original.id);
      assert.equal(result.published, true);
    });
  });
});

describe("runIndex publication safety", () => {
  it("keeps the previous generation when a PDF fails transiently, then publishes after recovery", async () => {
    await withCatalogSite(async (site) => {
      const source = site.source();
      const store = new MemoryStore();
      await indexOnce(store, source);

      site.set("/File/one.pdf", { body: "unavailable", contentType: "text/plain", status: 503 });
      const failed = await indexOnce(store, source);
      assert.equal(failed.published, false);
      assert.equal(failed.report.status, "partial");
      assert.equal((await store.currentMeta())?.generation, 1);
      assert.equal((await store.listPage(1, null, 100)).length, 7);

      site.set("/File/one.pdf", pdfRoute("one", '"one-1"'));
      const recovered = await indexOnce(store, source);
      assert.equal(recovered.published, true);
      assert.equal(recovered.generation, 2);
    });
  });

  it("does not publish when the page budget is exhausted", async () => {
    await withCatalogSite(async (site) => {
      const store = new MemoryStore();
      const result = await indexOnce(store, site.source({ maxPages: 2 }));
      assert.equal(result.published, false);
      assert.equal(result.report.budgetExhausted, true);
      assert.equal(await store.currentMeta(), null);
    });
  });

  it("does not publish when a seed page is missing", async () => {
    await withCatalogSite(async (site) => {
      const store = new MemoryStore();
      site.set("/eBook-Myanmar.htm", { body: "gone", contentType: "text/plain", status: 404 });
      const result = await indexOnce(store, site.source());
      assert.equal(result.published, false);
      assert.equal(await store.currentMeta(), null);
    });
  });
});
