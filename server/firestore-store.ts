import { FieldPath, Firestore } from "@google-cloud/firestore";
import { type BookRecord, sortKeyFor } from "./model";
import { type CatalogMeta, type CatalogStore, type PageAnchor, isListedRecord } from "./store";

const BATCH_LIMIT = 400;

export class FirestoreStore implements CatalogStore {
  constructor(
    private readonly db: Firestore,
    private readonly namespace: string = "",
  ) {}

  async currentMeta(): Promise<CatalogMeta | null> {
    const snapshot = await this.db.doc(`${this.namespace}catalog/current`).get();
    return snapshot.exists ? (snapshot.data() as CatalogMeta) : null;
  }

  async readGeneration(generation: number): Promise<BookRecord[]> {
    const snapshot = await this.books(generation).get();
    return snapshot.docs.map((doc) => toRecord(doc.data()));
  }

  async stage(generation: number, records: BookRecord[]): Promise<void> {
    await this.dropGeneration(generation);
    for (let offset = 0; offset < records.length; offset += BATCH_LIMIT) {
      const batch = this.db.batch();
      for (const record of records.slice(offset, offset + BATCH_LIMIT)) {
        const data: Record<string, unknown> = { ...record };
        if (isListedRecord(record)) data.sortKey = sortKeyFor(record.title);
        batch.set(this.books(generation).doc(record.id), data);
      }
      await batch.commit();
    }
  }

  async dropGeneration(generation: number): Promise<void> {
    await this.db.recursiveDelete(this.db.doc(`${this.namespace}generations/${generation}`));
  }

  async publish(meta: CatalogMeta): Promise<void> {
    await this.db.doc(`${this.namespace}catalog/current`).set(meta);
  }

  async retainFrom(generation: number): Promise<void> {
    const refs = await this.db.collection(`${this.namespace}generations`).listDocuments();
    for (const ref of refs) {
      if (Number(ref.id) < generation) await this.db.recursiveDelete(ref);
    }
  }

  async listPage(generation: number, after: PageAnchor | null, limit: number): Promise<BookRecord[]> {
    let query = this.books(generation).orderBy("sortKey").orderBy(FieldPath.documentId());
    if (after) query = query.startAfter(after.sortKey, after.id);
    const snapshot = await query.limit(limit).get();
    return snapshot.docs.map((doc) => toRecord(doc.data()));
  }

  async getBook(generation: number, id: string): Promise<BookRecord | null> {
    const snapshot = await this.books(generation).doc(id).get();
    return snapshot.exists ? toRecord(snapshot.data()!) : null;
  }

  private books(generation: number) {
    return this.db.collection(`${this.namespace}generations/${generation}/books`);
  }
}

function toRecord(data: Record<string, unknown>): BookRecord {
  const { sortKey: _sortKey, ...record } = data;
  return record as unknown as BookRecord;
}
