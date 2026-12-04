import { createHash } from "node:crypto";
import type { Language } from "./sources";

export type Availability = "available" | "missing" | "withdrawn";

export interface BookRecord {
  id: string;
  title: string;
  author: string | null;
  language: Language | null;
  canonicalUrl: string;
  aliases: string[];
  digest: string;
  revision: string;
  byteLength: number;
  sourcePages: string[];
  section: string;
  firstSeen: string;
  lastSeen: string;
  availability: Availability;
  missingScans: number;
}

export interface Observation {
  url: string;
  digest: string;
  byteLength: number;
  title: string;
  author: string | null;
  language: Language | null;
  sourcePages: string[];
  section: string;
}

export interface AssetEntry {
  url: string;
  etag: string | null;
  lastModified: string | null;
  digest: string;
  byteLength: number;
  checkedAt: string;
}

export function sha256Hex(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export function bookIdFor(canonicalUrl: string): string {
  return `bk_${sha256Hex(canonicalUrl).slice(0, 16)}`;
}

export function revisionFor(digest: string): string {
  return `r${digest.slice(0, 16)}`;
}

export function sortKeyFor(title: string): string {
  return title.normalize("NFC").toLocaleLowerCase("en");
}
