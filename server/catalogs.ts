import type { BookKind } from "./model";
import { DHAMMA_AUDIO_SOURCE, DHAMMA_SOURCE, type SourceConfig } from "./sources";

export interface CatalogDefinition {
  name: "books" | "audio";
  kind: BookKind;
  source: SourceConfig;
  namespace: string;
}

export const BOOKS_CATALOG: CatalogDefinition = {
  name: "books",
  kind: "pdf",
  source: DHAMMA_SOURCE,
  namespace: "",
};

export const AUDIO_CATALOG: CatalogDefinition = {
  name: "audio",
  kind: "audio",
  source: DHAMMA_AUDIO_SOURCE,
  namespace: "audio-",
};
