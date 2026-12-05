export type CatalogName = "books" | "audio";

export type FileFormat = "pdf" | "mp3";

export interface BookItem {
  id: string;
  title: string;
  author: string | null;
  language: string | null;
  revision: string;
  contentUrl: string;
  sourcePage: string;
}

export interface CatalogPage {
  items: BookItem[];
  nextCursor: string | null;
}
