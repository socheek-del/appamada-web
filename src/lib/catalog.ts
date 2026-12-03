import { fixture } from "../data/fixture";
import type { CatalogRelease } from "../types";
import { libraryStore } from "./storage";

interface Manifest {
  schemaVersion: number;
  releaseId: string;
  shards: Array<{ path: string; sha256: string }>;
}

const baseUrl = import.meta.env.BASE_URL;

export async function loadCatalog(): Promise<{ catalog: CatalogRelease; source: "current" | "cached" | "fixture" }> {
  try {
    const response = await fetch(`${baseUrl}catalog/current.json`, { cache: "no-store" });
    if (!response.ok) throw new Error(`Catalog manifest returned ${response.status}.`);
    const manifest = await response.json() as Manifest;
    const catalog = await fetchRelease(manifest);
    await libraryStore.setCatalog(catalog).catch(() => undefined);
    return { catalog, source: "current" };
  } catch {
    const cached = await libraryStore.getCatalogs().catch(() => []);
    if (cached.length) return { catalog: cached.sort((a, b) => b.releaseId.localeCompare(a.releaseId))[0], source: "cached" };
    return { catalog: fixture, source: "fixture" };
  }
}

async function fetchRelease(manifest: Manifest): Promise<CatalogRelease> {
  if (manifest.schemaVersion !== 1 || !manifest.releaseId || !Array.isArray(manifest.shards) || !manifest.shards.length) {
    throw new Error("Unsupported or incomplete catalog manifest.");
  }
  const merged = { schemaVersion: 1 as const, releaseId: manifest.releaseId, sections: [], teachers: [], collections: [], items: [], assets: [] } as CatalogRelease;
  for (const shard of manifest.shards) {
    const path = shard.path.startsWith("/") ? shard.path.slice(1) : shard.path;
    const response = await fetch(`${baseUrl}${path}`, { cache: "force-cache" });
    if (!response.ok) throw new Error(`Catalog shard returned ${response.status}.`);
    const bytes = await response.arrayBuffer();
    await verifySha256(bytes, shard.sha256);
    const data = JSON.parse(new TextDecoder().decode(bytes)) as CatalogRelease;
    if (data.schemaVersion !== 1 || data.releaseId !== manifest.releaseId) throw new Error("Catalog shard does not match its release manifest.");
    merged.sections.push(...data.sections);
    merged.teachers.push(...data.teachers);
    merged.collections.push(...data.collections);
    merged.items.push(...data.items);
    merged.assets.push(...data.assets);
  }
  validateCatalog(merged);
  return merged;
}

async function verifySha256(bytes: ArrayBuffer, expected: string): Promise<void> {
  if (!/^[0-9a-f]{64}$/i.test(expected)) throw new Error("Catalog shard is missing a SHA-256 checksum.");
  if (!globalThis.crypto?.subtle) throw new Error("SHA-256 checks are unavailable.");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  const hex = [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
  if (hex.toLowerCase() !== expected.toLowerCase()) throw new Error("Catalog shard checksum did not match.");
}

function validateCatalog(catalog: CatalogRelease): void {
  const unique = (values: Array<{ id: string }>, label: string) => {
    const ids = values.map(({ id }) => id);
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length) throw new Error(`Catalog has duplicate or empty ${label} IDs.`);
  };
  unique(catalog.sections, "section");
  unique(catalog.teachers, "teacher");
  unique(catalog.collections, "collection");
  unique(catalog.items, "item");
  unique(catalog.assets, "asset");
  const teacherIds = new Set(catalog.teachers.map(({ id }) => id));
  const itemIds = new Set(catalog.items.map(({ id }) => id));
  const collectionIds = new Set(catalog.collections.map(({ id }) => id));
  const assetIds = new Set(catalog.assets.map(({ id }) => id));
  for (const item of catalog.items) {
    if (!item.teacherIds.every((id) => teacherIds.has(id)) || !item.assetIds.every((id) => assetIds.has(id))) throw new Error(`Catalog item ${item.id} has a missing reference.`);
    if (item.collectionId && !collectionIds.has(item.collectionId)) throw new Error(`Catalog item ${item.id} references a missing collection.`);
  }
  for (const asset of catalog.assets) if (!itemIds.has(asset.itemId)) throw new Error(`Catalog asset ${asset.id} has no item.`);
}
