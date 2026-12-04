import { type AssetEntry, type BookRecord, sortKeyFor } from "./model";

export interface CatalogMeta {
  generation: number;
  publishedAt: string;
  listed: number;
  withdrawn: number;
  report: string | null;
}

export interface PageAnchor {
  sortKey: string;
  id: string;
}

export interface CatalogStore {
  currentMeta(): Promise<CatalogMeta | null>;
  readGeneration(generation: number): Promise<BookRecord[]>;
  stage(generation: number, records: BookRecord[]): Promise<void>;
  dropGeneration(generation: number): Promise<void>;
  publish(meta: CatalogMeta): Promise<void>;
  retainFrom(generation: number): Promise<void>;
  listPage(generation: number, after: PageAnchor | null, limit: number): Promise<BookRecord[]>;
  getBook(generation: number, id: string): Promise<BookRecord | null>;
  getAsset(url: string): Promise<AssetEntry | null>;
  putAsset(entry: AssetEntry): Promise<void>;
}

export function isListedRecord(record: Pick<BookRecord, "availability">): boolean {
  return record.availability !== "withdrawn";
}

export function compareKeys(a: PageAnchor, b: PageAnchor): number {
  const byKey = Buffer.compare(Buffer.from(a.sortKey), Buffer.from(b.sortKey));
  if (byKey !== 0) return byKey;
  return Buffer.compare(Buffer.from(a.id), Buffer.from(b.id));
}

export class MemoryStore implements CatalogStore {
  private meta: CatalogMeta | null = null;
  private readonly generations = new Map<number, Map<string, BookRecord>>();
  private readonly assets = new Map<string, AssetEntry>();

  async currentMeta(): Promise<CatalogMeta | null> {
    return this.meta ? { ...this.meta } : null;
  }

  async readGeneration(generation: number): Promise<BookRecord[]> {
    return [...(this.generations.get(generation)?.values() ?? [])].map((record) => structuredClone(record));
  }

  async stage(generation: number, records: BookRecord[]): Promise<void> {
    this.generations.set(generation, new Map(records.map((record) => [record.id, structuredClone(record)])));
  }

  async dropGeneration(generation: number): Promise<void> {
    this.generations.delete(generation);
  }

  async publish(meta: CatalogMeta): Promise<void> {
    this.meta = { ...meta };
  }

  async retainFrom(generation: number): Promise<void> {
    for (const existing of [...this.generations.keys()]) {
      if (existing < generation) this.generations.delete(existing);
    }
  }

  async listPage(generation: number, after: PageAnchor | null, limit: number): Promise<BookRecord[]> {
    const listed = [...(this.generations.get(generation)?.values() ?? [])]
      .filter(isListedRecord)
      .map((record) => ({ record, sortKey: sortKeyFor(record.title) }))
      .sort((a, b) => compareKeys({ sortKey: a.sortKey, id: a.record.id }, { sortKey: b.sortKey, id: b.record.id }));
    const start = after
      ? listed.findIndex((entry) => compareKeys({ sortKey: entry.sortKey, id: entry.record.id }, after) > 0)
      : 0;
    if (start === -1) return [];
    return listed.slice(start, start + limit).map((entry) => structuredClone(entry.record));
  }

  async getBook(generation: number, id: string): Promise<BookRecord | null> {
    const record = this.generations.get(generation)?.get(id);
    return record ? structuredClone(record) : null;
  }

  async getAsset(url: string): Promise<AssetEntry | null> {
    const entry = this.assets.get(url);
    return entry ? { ...entry } : null;
  }

  async putAsset(entry: AssetEntry): Promise<void> {
    this.assets.set(entry.url, { ...entry });
  }
}
