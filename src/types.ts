export type Locale = "en" | "my";
export type Format = "book" | "talk" | "video" | "course" | "link";
export type AssetKind = "pdf" | "audio" | "video";

export interface CatalogSection {
  id: string;
  title: string;
  type: "catalog" | "external";
  language: "en" | "my" | "both";
  href: string;
  sortKey: number;
}

export interface Teacher {
  id: string;
  name: string;
  alternateNames: string[];
  sourceUrl: string;
  itemIds: string[];
}

export interface Collection {
  id: string;
  title: string;
  teacherIds: string[];
  itemIds: string[];
  sourceUrl: string;
  language: "en" | "my";
  format: Format;
}

export interface Asset {
  id: string;
  itemId: string;
  kind: AssetKind;
  originalUrl: string;
  activeUrl: string;
  revision: string;
  sourcePage: string;
  capabilities: {
    playback: "unverified" | "verified" | "source-only";
    readableBytes: "unverified" | "verified" | "blocked";
    resumable: "unverified" | "verified" | "unsupported";
  };
  pageCount?: number;
  durationMs?: number;
  sizeBytes?: number;
  mediaType?: string;
}

export interface LibraryItem {
  id: string;
  title: string;
  originalTitle?: string;
  subtitle?: string;
  teacherIds: string[];
  collectionId?: string;
  language: "en" | "my" | "pli";
  format: Format;
  topics: string[];
  sourcePage: string;
  assetIds: string[];
  publishedLabel?: string;
  cover: "leaf" | "linework" | "sand" | "night";
  featured?: boolean;
}

export interface CatalogRelease {
  schemaVersion: 1;
  releaseId: string;
  sections: CatalogSection[];
  teachers: Teacher[];
  collections: Collection[];
  items: LibraryItem[];
  assets: Asset[];
}

export interface Bookmark {
  id: string;
  itemId: string;
  assetId?: string;
  location: number;
  label?: string;
  updatedAt: number;
}

export interface SavedAsset {
  assetId: string;
  itemId: string;
  revision: string;
  fileName: string;
  sizeBytes: number;
  savedAt: number;
  title: string;
  kind: AssetKind;
}

export interface Progress {
  itemId: string;
  assetId?: string;
  location: number;
  updatedAt: number;
}
