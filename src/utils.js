export function formatBytes(value) {
  if (!Number.isFinite(value) || value < 0) return "—";
  if (value < 1024) return `${Math.round(value)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = value / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(size)} ${units[unit]}`;
}

export function validPdfHeader(bytes) {
  const prefix = new TextDecoder().decode(bytes.slice(0, 5));
  return prefix === "%PDF-";
}

export function apiUrl(path, apiOrigin = "", base = document.baseURI) {
  if (apiOrigin) return new URL(path, `${apiOrigin.replace(/\/$/, "")}/`).toString();
  return new URL(path, base).toString();
}

export function clampPage(value, pageCount) {
  const page = Number.parseInt(String(value), 10);
  if (!Number.isInteger(page) || page < 1 || page > pageCount) return null;
  return page;
}

export function searchBooks(books, query) {
  const needle = String(query || "").trim().toLocaleLowerCase();
  if (!needle) return books;
  return books.filter((book) => [book.title, book.author, ...(book.variants || [])]
    .filter(Boolean).some((text) => text.toLocaleLowerCase().includes(needle)));
}

export function cacheKey(assetId, revision) {
  return `${encodeURIComponent(assetId)}:${encodeURIComponent(revision)}`;
}
