# Session record

2026-12-05 · Verified theme, language, cache, download and catalog paging against fixture catalogs. Index, api and reader remain open. The first full index scan was stopped at the 30-minute background limit with no output, so it was restarted with a 2-hour limit. While it runs it holds the Firestore emulator on port 8180, so the emulator-backed store tests and `npm run local` wait for it to exit.

## Verification

Fixture catalogs served by scripts in data/verify (gitignored):

- `npm test` (node --import tsx --test "server/*.test.ts"): 55 passed, 0 failed.
- `npm run typecheck`: no errors.
- `npm run build`: built; main JS chunk 687 kB (Vite chunk-size warning).
- Six-book fixture (127.0.0.1:8090): browser.mjs 18 passed; acceptance.mjs 11 passed; extras.mjs 6 passed.
- 126-book fixture (127.0.0.1:8091, serve-large.ts): paging.mjs 5 passed. Covers 50, 100 and 126 books across three API pages, a failed second page that shows an error and recovers on retry, no duplicate titles, and the Myanmar title and unknown-author label present.
- Scanned fixture (127.0.0.1:8092, serve-scan.ts with make-scan.mjs): scan-reader.mjs 4 passed. Covers an image-only two-page PDF painting ink on both pages, paging, and zoom on desktop and iPhone 13 emulation.
- `./init.sh` was not run: it runs `npm ci`, which would reinstall node_modules while the index run uses them.

## Feature status

- Passing: theme, language, cache, download, catalog.
- Open: index (full scan pending), api (emulator store tests pending), reader (fixture scans pass; still needs real scanned PDFs from the index and a physical mobile device).

## Known issues

- The theme palette is neutral, not warm. The blueprint's "warm neutrals" was read against the no-cream, orange or yellow rule.
- Myanmar strings are a draft pending native review. Source titles may be legacy-encoded.
- The indexer validates only the PDF header and %%EOF marker.
- A 404 on a non-seed listing page still publishes, and can withdraw books after two scans.
- showSaveFilePicker is Chromium-only. The anchor fallback cannot detect cancellation.
- All PDF tests use small fixtures (text PDFs and a 0.7 MB image-only scan). Large real scans and physical devices are untested.
- The GitHub Pages workflow cannot serve /v1. Do not merge to main.

## Next feature

index
