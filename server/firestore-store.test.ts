import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Firestore } from "@google-cloud/firestore";
import type { BookRecord } from "./model";
import { sortKeyFor } from "./model";
import { FirestoreStore } from "./firestore-store";
import { runIndex } from "./indexer";
import { type CatalogStore, MemoryStore, type PageAnchor } from "./store";
import { fetcherFor, withCatalogSite } from "./testing/catalog-fixture";

const EMULATOR = process.env.FIRESTORE_EMULATOR_HOST;

async function clear(db: Firestore): Promise<void> {
  for (const name of ["generations", "catalog", "assets"]) await db.recursiveDelete(db.collection(name));
}

async function listAll(store: CatalogStore, generation: number, pageSize: number): Promise<BookRecord[]> {
  const out: BookRecord[] = [];
  let after: PageAnchor | null = null;
  for (;;) {
    const page = await store.listPage(generation, after, pageSize);
    out.push(...page);
    if (page.length < pageSize) return out;
    const last = page[page.length - 1];
    after = { sortKey: sortKeyFor(last.title), id: last.id };
  }
}

describe("FirestoreStore against the emulator", { skip: EMULATOR ? false : "run with npm run test:emulator" }, () => {
  it("runs a full index and matches the in-memory store exactly", async () => {
    await withCatalogSite(async (site) => {
      const db = new Firestore({ projectId: "appamada-local" });
      await clear(db);
      const source = site.source();
      const memory = new MemoryStore();
      await runIndex({ store: memory, source, fetcher: fetcherFor(source), reportDir: null });
      const firestore = new FirestoreStore(db);
      const result = await runIndex({ store: firestore, source, fetcher: fetcherFor(source), reportDir: null });
      assert.equal(result.published, true);

      const meta = await firestore.currentMeta();
      assert.equal(meta?.generation, 1);
      const fromFirestore = await listAll(firestore, 1, 2);
      const fromMemory = await listAll(memory, 1, 2);
      assert.equal(fromFirestore.length, 6);
      assert.deepEqual(
        fromFirestore.map((book) => book.id),
        fromMemory.map((book) => book.id),
      );
      for (const book of fromFirestore) assert.equal("sortKey" in book, false);
      await db.terminate();
    });
  });

  it("omits withdrawn books from ordered pages", async () => {
    await withCatalogSite(async (site) => {
      const db = new Firestore({ projectId: "appamada-local" });
      await clear(db);
      const source = site.source();
      const memory = new MemoryStore();
      await runIndex({ store: memory, source, fetcher: fetcherFor(source), reportDir: null });
      const records = await memory.readGeneration(1);
      const [withdrawn, ...kept] = records;
      const staged = [{ ...withdrawn, availability: "withdrawn" as const }, ...kept];

      const firestore = new FirestoreStore(db);
      await firestore.stage(1, staged);
      await firestore.publish({ generation: 1, publishedAt: new Date().toISOString(), listed: kept.length, withdrawn: 1, report: null });

      const listed = await listAll(firestore, 1, 2);
      assert.equal(listed.length, kept.length);
      assert.equal(listed.some((book) => book.id === withdrawn.id), false);
      await db.terminate();
    });
  });

  it("keeps the current and previous generations and drops older ones", async () => {
    await withCatalogSite(async (site) => {
      const db = new Firestore({ projectId: "appamada-local" });
      await clear(db);
      const source = site.source();
      const memory = new MemoryStore();
      await runIndex({ store: memory, source, fetcher: fetcherFor(source), reportDir: null });
      const records = await memory.readGeneration(1);

      const firestore = new FirestoreStore(db);
      for (const generation of [1, 2, 3]) {
        await firestore.stage(generation, records);
      }
      await firestore.retainFrom(2);
      assert.deepEqual(await firestore.readGeneration(1), []);
      assert.equal((await firestore.readGeneration(2)).length, records.length);
      assert.equal((await firestore.readGeneration(3)).length, records.length);
      await db.terminate();
    });
  });

  it("round-trips asset validators by URL", async () => {
    const db = new Firestore({ projectId: "appamada-local" });
    await clear(db);
    const firestore = new FirestoreStore(db);
    const url = "https://dhammadownload.com/File/a.pdf";
    assert.equal(await firestore.getAsset(url), null);
    await firestore.putAsset({ url, etag: '"abc"', lastModified: null, digest: "d".repeat(64), byteLength: 9, checkedAt: "2026-01-01T00:00:00.000Z" });
    const entry = await firestore.getAsset(url);
    assert.equal(entry?.etag, '"abc"');
    assert.equal(entry?.byteLength, 9);
    await db.terminate();
  });
});
