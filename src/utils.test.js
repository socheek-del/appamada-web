import test from "node:test";
import assert from "node:assert/strict";
import { apiUrl, cacheKey, clampPage, formatBytes, searchBooks, validPdfHeader } from "./utils.js";

test("byte counts use compact binary units", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(-1), "—");
});

test("PDF verification checks the header and preserves page bounds", () => {
  assert.equal(validPdfHeader(new TextEncoder().encode("%PDF-1.7")), true);
  assert.equal(validPdfHeader(new TextEncoder().encode("not pdf")), false);
  assert.equal(clampPage("8", 9), 8);
  assert.equal(clampPage("10", 9), null);
  assert.equal(clampPage("0", 9), null);
});

test("catalog search includes recorded source spelling variants", () => {
  const books = [{ title: "Meditation manual", author: "Ashin Example", variants: ["Meditation Manul"] }, { title: "မြန်မာစာ", author: null }];
  assert.equal(searchBooks(books, "MANUL").length, 1);
  assert.equal(searchBooks(books, "မြန်မာ").length, 1);
  assert.equal(searchBooks(books, "").length, 2);
});

test("API paths respect an app subdirectory and a configured API origin", () => {
  assert.equal(apiUrl("/v1/books", "", "https://reader.test/app/"), "https://reader.test/v1/books");
  assert.equal(apiUrl("/v1/books", "https://api.test/", "https://reader.test/app/"), "https://api.test/v1/books");
  assert.equal(cacheKey("asset/a", "rev 1"), "asset%2Fa:rev%201");
});
