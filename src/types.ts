export type BookKind = "pdf" | "audio";

export interface BookItem {
  id: string;
  kind: BookKind;
  title: string;
  author: string | null;
  language: string | null;
  revision: string;
  contentUrl: string;
  sourcePage: string;
}

export interface BooksPage {
  items: BookItem[];
  nextCursor: string | null;
}
