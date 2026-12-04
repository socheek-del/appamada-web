export interface BookItem {
  id: string;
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
