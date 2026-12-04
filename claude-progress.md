# Session record

2026-12-05 · Verified theme, language, cache and download against the fixture catalog. Index, api, catalog and reader remain open. The full index scan holds the Firestore emulator on port 8180, so the emulator-backed store tests and `npm run local` wait for it to exit.

## Verification

Fixture catalog, verifier on 127.0.0.1:8090:

- `npm test` (node --import tsx --test "server/*.test.ts"): 55 passed, 0 failed.
- `npm run typecheck`: no errors.
- `npm run build`: built; main JS chunk 687 kB (Vite chunk-size warning).
- `node data/verify/browser.mjs` (Playwright): 18 passed, 0 failed.
- `node data/verify/acceptance.mjs`: 11 passed, 0 failed. Covers live System theme, offline persistence across a real relaunch, interrupted transfer retry, cancel then complete, export byte-identical to the server copy, and export after clearing private storage.
- `node data/verify/extras.mjs`: 6 passed, 0 failed. Covers Myanmar export feedback, exported PDF opening in PDF.js, locale fallback, dark reader chrome, and phone reader zoom.
- `./init.sh` was not run: it runs `npm ci`, which would reinstall node_modules while the full index scan uses them. Run it after the scan exits.

## Feature status

- Passing: theme, language, cache, download.
- Open: index (full scan pending), api (emulator store tests pending), catalog (load-more needs more than 50 books), reader (scanned PDFs and a physical mobile device not yet tested).

## Known issues

- The theme palette is neutral, not warm. The blueprint's "warm neutrals" was read against the no-cream, orange or yellow rule.
- Myanmar strings are a draft pending native review. Source titles may be legacy-encoded.
- The indexer validates only the PDF header and %%EOF marker.
- showSaveFilePicker is Chromium-only. The anchor fallback cannot detect cancellation.
- Fixture PDFs are one-page text files. Real scanned PDFs are untested.
- The GitHub Pages workflow cannot serve /v1. Do not merge to main.

## Next feature

index
