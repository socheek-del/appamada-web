import { createHash } from "node:crypto";
import type { Language } from "./sources";

export type Availability = "available" | "missing" | "withdrawn";

export interface Validators {
  etag: string | null;
  lastModified: string | null;
}

export type BookKind = "pdf" | "audio";

export interface FileFacts {
  kind: BookKind;
  revision: string;
  byteLength: number | null;
  validators: Validators | null;
}

export function mediaTypeFor(kind: BookKind): string {
  return kind === "audio" ? "audio/mpeg" : "application/pdf";
}

export function extensionFor(kind: BookKind): string {
  return kind === "audio" ? "mp3" : "pdf";
}

export interface BookRecord extends FileFacts {
  id: string;
  title: string;
  author: string | null;
  language: Language | null;
  canonicalUrl: string;
  sourcePages: string[];
  section: string;
  firstSeen: string;
  lastSeen: string;
  availability: Availability;
  missingScans: number;
}

export interface Observation extends FileFacts {
  url: string;
  title: string;
  author: string | null;
  language: Language | null;
  sourcePages: string[];
  section: string;
}

export function sha256Hex(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export function bookIdFor(canonicalUrl: string): string {
  return `bk_${sha256Hex(canonicalUrl).slice(0, 16)}`;
}

export function revisionFor(fingerprint: string): string {
  return `r${fingerprint.slice(0, 16)}`;
}

export function sortKeyFor(title: string): string {
  return title.normalize("NFC").toLocaleLowerCase("en");
}
