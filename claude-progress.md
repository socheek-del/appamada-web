# Session record

2026-12-05 · Replaced the download-based indexer with URL identity and byte-range probes, then ran a full real-site scan. Run 4 published generation 1 with 2439 books and a reconciled candidate count. Run 5 (conditional rescan) left all 2439 books unchanged, and an interrupted scan left the published generation intact. Index and api pass.

Added audio. MP3 talks index as kind `audio` with one head-range probe. The API streams them with single byte ranges (206 and 416), and the client plays them in-app with seeking and saves the complete file. The audio acceptance scenario passes on a 600-second fixture served through the app handler. The local server restarted on the new build at 06:27 UTC. The first scan that indexes real audio is the scheduled one, around 08:02 UTC. Reader remains open; it needs a physical device.

History of real-site runs (logs in data/logs/):

- Runs 1 and 2: killed at the 30-minute and 2-hour limits with no output and a failed emulator export. Fixed by adding per-request logging (commit 614bb54).
- Run 3: downloaded full PDF bodies at about 3 MB/s (some files 490–690 MB). Stopped at the user's direction to index without downloading. Replaced by probe-based indexing (commit c793480).
- Run 4: probe-based full scan. Result below. Log: data/logs/index-run-4.log.
- Run 5: idempotent rescan with conditional requests. Generation 2 published. Unchanged 2439, created 0, revised 0, missing 0, withdrawn 0. Same 414 pages, 2629 candidates and 198 issues as run 4. All 2439 probes answered 304 (run 4 fetched them). Log: data/logs/index-run-5.log.
- Run 6: interrupted on purpose after 61 requests with SIGTERM. The scan never published. After restarting the local server, catalog generation 2 was still served with 2439 books, and the latest report still read `published gen 2`. Log: data/logs/index-run-6-interrupted.log.

## Verification

- `./init.sh`: npm ci and build passed. Main JS chunk 687 kB (Vite chunk-size warning).
- `npm test`: 59 passed, 0 failed. The three emulator store tests skip without FIRESTORE_EMULATOR_HOST.
- `npm run typecheck`: no errors.
- `npm run test:emulator` (fresh in-memory Firestore emulator): 3 passed. Full index matches the in-memory store; withdrawn books are omitted from pages; old generations are dropped.
- Live API against the real index on the local Firestore emulator (19 checks, run over 127.0.0.1 HTTP and over the LAN HTTPS address with the local CA trusted): 2439 books listed across 25 pages of 100; unique IDs; contract fields present; 17 books without author; 2315 titles with Myanmar script; single-book lookup; unknown ID returns 404; malformed cursor returns 400; content returns 200 with application/pdf, Content-Length equal to the body (234,851,107 bytes), `%PDF-` at the start, `%%EOF` at the end, and an ETag; a stale revision returns 410; CA certificate served; app shell served.
- `api.test.ts` (in the 59 unit tests) covers cursor survival across one publish, expiry after two, 410 for withdrawn books, 503 for transient upstream failures, and revision-pinned delivery. It runs against the in-memory store; the Firestore store is covered by the emulator suite and the live check.
- Earlier fixture catalogs (data/verify, gitignored): six-book browser, acceptance and extras suites; 126-book paging suite; scanned-PDF reader suite. All passed on the previous code. The probe change does not touch the reader path.
- Run 4 (full real site, 2026-12-05, about 69 minutes):
  - 414 pages visited, 0 failed, 3 gone (404).
  - 2629 candidate PDF links. 2439 validated and published as generation 1.
  - 198 issues recorded. Created 2439; revised 0; unchanged 0; missing 0; withdrawn 0 (first scan).
- Reconciliation of run 4 (candidates and issues):
  - 2629 candidates = 2439 validated + 190 candidate-level issues.
  - The 190 issues: 171 HTTP 404, 12 "no end-of-file marker", 4 "not a PDF", 3 HTTP 403 (directory-like links such as MP3Library/, MP4Library/, Video-Library/).
  - Other issues: 5 offsite PDFs on abhidhammafoundation.org; 3 page-level HTTP 404s (Contribute-to-dhammadownload-1.htm, _private/AbhidhammaInEnglish.htm, live_copy(1).htm).
  - 190 + 5 + 3 = 198 issues.
- Links skipped by extension (not PDFs): mp4 16235, wmv 619, mp3 30478, jpg 30, doc 45, gif 4, wma 1506, pptx 16, docx 1, mpg 1.

### Audio (this session)

- `npm test`: 68 passed, 0 failed. The new tests cover audio listing kind, full and range GET (206, 416), 503 and 410 origin cases, PDFs ignoring Range, and the indexer's audio publish and 304 rescan.
- `npm run typecheck`: no errors. `npm run build`: passed.
- `npm run test:emulator`: 3 passed on the audio-aware store.
- Browser acceptance: `node --import tsx data/verify/serve.ts` (fixture on port 8099, a 600-second talk.mp3 served through the real indexer and app handler), then `NODE_PATH=/opt/homebrew/lib/node_modules node data/verify/check.cjs`. Results:
  - Nine listed books. Audio rows show an Audio pill, Play and Download. PDF rows show View and Download and no Audio pill.
  - Play opens the player with duration 600 s. Seeking to 300 s lands at 300 s.
  - Requests for the content endpoint: `206 bytes=0-`, `206 bytes=4784128-`, `206 bytes=4882432-`. The seek produced a non-zero range start.
  - Download saves "Dhamma Talk One.mp3", and its bytes equal the served file. Back closes the player.
  - PDF View renders page 1. PDF download saves "Abhidhamma Vol 1.pdf". Zero page errors and zero console errors.
  - Screenshots: data/verify/list.png, player.png, reader.png.
- data/verify is gitignored. The fixture and check script are local tools, not part of the repo's test suite.
- Not yet verified: audio indexed from the real site. The scheduled scan is the first real run with audio.

## End-of-file investigation (12 candidates)

- Ashin-PonnyarNanda-ChiTineChoLoteKyoeOhatSoe.pdf: `%%EOF` is 4091 bytes from the end. The probe only reads the last 1 KiB, so this is a probe false negative. One real book is missing from the catalog.
- The other 11: no `%%EOF` in the last 16 KiB. Bhaddanta-Tilokarbhivamsa-PahtamagyiGrade-Exam-Question-2005.pdf (917,504 bytes) was fetched in full: no `%%EOF` and no `startxref`, so it is truncated or corrupt at the origin.
- Decision: keep the 1 KiB probe window. Widening it would not change existing fingerprints, but it would need a code change after the acceptance scan and another full re-index. Recorded as a known gap.

## Feature status

- Passing: theme, language, cache, download, catalog, index, api, audio.
- Open: reader (fixture scans pass; real scanned PDFs from the index are not yet opened in-app; needs a physical mobile device).

## Serving

- Local server running with `npm run local`: http://192.168.1.106:8080 and https://192.168.1.106:8443 on the LAN; http://127.0.0.1:8080 and https://127.0.0.1:8443 on this Mac.
- CA certificate for other devices: http://192.168.1.106:8080/tls/ca.crt. Install it on each device before the HTTPS address is trusted. The LAN IP is part of the certificate, so a different IP needs new certificates.
- Catalog generation 2 (2439 books). The index reruns every 6 hours while the server runs. The next scheduled scan, around 08:02 UTC, is the first to index audio. Log: data/logs/local-audio.log.

## Known issues

- The probe validates the PDF header and `%%EOF` within the last 1 KiB only. Ashin-PonnyarNanda-ChiTineChoLoteKyoeOhatSoe.pdf is missed because its end marker sits 4 KiB from the end. Eleven other files lack an end marker and appear truncated at the origin.
- The probe does not hash full bodies. An in-place edit that keeps length, validators and both slices is not detected.
- Identical content at different URLs stays as separate books. No cross-URL dedupe.
- The reader fetches the full origin PDF on every open (the proxy sends Accept-Ranges: none). Files of 490–690 MB will be slow.
- A 404 on a non-seed listing page still publishes, and can withdraw books after two scans.
- The content proxy checks Content-Length against the record only; it does not check the body hash.
- Myanmar strings are a draft pending native review. Source titles may be legacy-encoded.
- showSaveFilePicker is Chromium-only. The anchor fallback cannot detect cancellation.
- The theme palette is neutral, not warm. The blueprint's "warm neutrals" was read against the no-cream, orange or yellow rule.
- All PDF tests use small fixtures (text PDFs and a 0.7 MB image-only scan). Large real scans and physical devices are untested.
- The local Firestore is the emulator, not production Firestore.
- The GitHub Pages workflow cannot serve /v1. Do not merge to main.
- Java 21 is needed for firebase-tools above 14.27.0. This Mac runs Java 19 and firebase-tools is pinned to 14.27.0.
- Audio is streamed only. It is not kept for offline use, so Play needs a connection.
- The audio fingerprint covers the length, validators and the first 1 KiB. A change past that slice that keeps length and validators is not detected.
- WMA and MP4 links are not indexed. The earlier scan skipped 1506 WMA and 16235 MP4 links.
- Generation 2 records have no `kind` until the next scan publishes. The client treats a missing kind as PDF.
- The real-site audio scan is unverified. Each new MP3 costs one probe paced at 750 ms per host, so every 1000 new files adds about 12 minutes to a full scan.
- The export status message from a download stays visible over the reader and player until dismissed.

## Next feature

reader: open real scanned and text PDFs from the index in the app, and page and zoom on a physical device.
