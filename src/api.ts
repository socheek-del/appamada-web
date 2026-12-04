import type { BookItem, BooksPage } from "./types";

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
  }
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { Accept: "application/json" }, signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError("network", 0);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(body?.error ?? "http", response.status);
  }
  return (await response.json()) as T;
}

export function fetchBooksPage(cursor: string | null, signal?: AbortSignal): Promise<BooksPage> {
  const params = new URLSearchParams({ limit: "50" });
  if (cursor) params.set("cursor", cursor);
  return getJson<BooksPage>(`/v1/books?${params}`, signal);
}

export function fetchBook(id: string, signal?: AbortSignal): Promise<BookItem> {
  return getJson<BookItem>(`/v1/books/${encodeURIComponent(id)}`, signal);
}
