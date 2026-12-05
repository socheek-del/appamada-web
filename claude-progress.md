# Session record

2026-12-05 · Playback no longer waits behind the crawl. The indexer starts every probe at once, and a playback request queued behind them and timed out. Playback now takes the next free slot ahead of queued crawl requests (commit b7d0bbe). After the restart at 08:42 UTC, the audio index published generation 1 at 08:53:14 UTC (29050 links, 414 pages, 0 failed), and a ranged MP3 request returns 206 with the correct Content-Range. Books generation 3 published at 09:26:17 UTC. The server stopped at 10:42:36 UTC at its background limit, and the emulator wrote no export on that stop, so both new generations are lost. Log: data/logs/local-server-7.log.

2026-12-05 · Audio is basics only. The audio index stores each MP3 link with its title, artist, language, source page and a revision from the canonical URL, and never requests the file during indexing. `/v1/audio` relays the origin's Range answers instead of checking them. Fixture acceptance and tests pass, and the LAN server restarted at 08:25 UTC on this code. Audio publishes after its listing crawl.

2026-12-05 · Replaced the download-based indexer with URL identity and byte-range probes, then ran a full real-site scan. Run 4 published generation 1 with 2439 books and a reconciled candidate count. Run 5 (conditional rescan) left all 2439 books unchanged, and an interrupted scan left the published generation intact. Index and api pass.

Split audio into its own catalog. MP3 talks index separately with their own generations, identities and API (`/v1/audio`), and the Books list is PDF-only. A separate Audio tab lists talks with Play (in-app, seeking by byte range) and Download (the complete file, identical bytes). The acceptance scenario passes on the fixture. The LAN server restarted at 07:18 UTC on this build. Books generation 2 is served. Audio has no published generation yet, so its initial scan started on restart, and `/v1/audio` answers 503 with Retry-After 60 until it publishes. Reader remains open; it needs a physical device.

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

### Audio catalog split (this session)

- `./init.sh`: exit 0 (npm ci and build).
- `npm test`: 70 passed, 0 failed. The tests cover the audio listing with no `kind` field and no leakage into books, 503 until audio publishes even when books are live, 206 and 416 content responses with `audio/mpeg`, 503 and 410 origin cases, PDFs ignoring Range, and the indexer's separate audio publish, exclusion of MP3s from books, and conditional rescan.
- `npm run typecheck`: exit 0.
- Browser acceptance: `node --import tsx data/verify/serve.ts` (fixture on port 8099, a 600-second talk.mp3 through the real indexer and app handler), then `NODE_PATH=/opt/homebrew/lib/node_modules node data/verify/check.cjs`. Exit 0. Results:
  - Books tab: 7 PDF books. Audio tab: 2 talks. The Books list has no Play buttons.
  - Play opens the player at duration 600 s. Seeking to 300 s lands at 300 s.
  - Content requests: `206 bytes=0-`, `206 bytes=4784128-`. The seek produced a non-zero range start.
  - Download saves "Dhamma Talk One.mp3", and its bytes equal the served file. Back closes the player.
  - PDF View renders page 1. PDF download saves "Abhidhamma Vol 1.pdf". Zero page errors and zero console errors.
  - Screenshots reviewed: data/verify/list.png (Books, PDF rows only) and data/verify/audio-list.png (Audio).
- Empty audio state: while audio has no generation, `/v1/audio` answers 503 `catalog_not_ready`. The Audio tab now shows "No audio is available yet." instead of an error. `NODE_PATH=/opt/homebrew/lib/node_modules node data/verify/empty-audio.cjs` against the live server printed EMPTY_AUDIO_OK. Re-run of the fixture acceptance after this change: exit 0.
- LAN server after restart: `/v1/books` walked 25 pages to 2439 unique books with no `kind` field, matching generation 2. `/v1/audio?limit=1` returned 503 `catalog_not_ready` with `Retry-After: 60`. http://192.168.1.106:8080 answered 200.
- data/verify is gitignored. The fixture and check script are local tools, not part of the repo's test suite.
- Not yet verified: audio indexed from the real site. The scan started by the restart is the first real run with audio.

### Crawl decision

- The books crawl still follows the audio navigation pages (AudioInEnglish.htm and AudioInMyanmar.htm), which the ebook seeds link to. Run 4 reached 227 PDF links through 107 audio-related pages, so excluding them would drop real books. No crawl change.
- The audio crawl likewise follows ebook pages to find artist listings.

### Playback queue (this session)

- Cause: `crawl.ts` starts every candidate's `probe()` in one `Promise.all`, and each probe waits for a slot in the fetcher's FIFO gate. A playback request in that queue waited behind all of them, so a ranged audio request hung past 90 seconds during the books rescan.
- Fix: the gate has an urgent lane, and `openFile` (playback and download) takes the next free slot ahead of queued crawl requests. Per-host pacing is unchanged.
- Test: `fetcher.test.ts` "starts a playback request before crawl requests that are already waiting for a slot". It failed before the fix (`/p1.htm` ran before `talk.mp3`) and passes after.
- `npm test`: 68 passed, 0 failed. `npm run typecheck`: exit 0.
- Live, during the books rescan: `/v1/books/…/content` returned 200 in 2.04 s and 2.21 s.
- Live audio, after the audio publish at 08:53:14 UTC: `Range: bytes=0-99` returned 206, `Content-Range: bytes 0-99/3655114`, `audio/mpeg`. `Range: bytes=1000000-1000099` returned 206 with 100 bytes. A full GET returned 200, `audio/mpeg`, 3,655,114 bytes in 3.5 s.

### Audio basics only (this session)

- The audio index stores each MP3 link with its title, artist, language, source page and a revision derived from the canonical URL. Indexing never requests the MP3 files. `/v1/audio` relays the origin's Range answers (206, or a full 200 when the origin ignores the range). An origin 416 becomes 410 `source_unavailable`. The length check and the 416 computation are gone.
- `npm test`: 67 passed, 0 failed. The three audio probe tests in `fetcher.test.ts` are removed. Indexer tests assert that no MP3 is requested on publish or rescan and that identities hold across rescans. API tests assert 206 relayed from the origin, 410 for an origin 416, and a full 200 relayed when the origin ignores a range. The audio fixture no longer contains `mislabeled.mp3`, since audio is no longer validated.
- `npm run typecheck`: exit 0.
- Fixture acceptance: `node --import tsx data/verify/serve.ts`, then `NODE_PATH=/opt/homebrew/lib/node_modules node data/verify/check.cjs`. Exit 0. Books 7, audio 2, duration 600, seekedTo 300, range responses `206 bytes=0-`, `206 bytes=4784128-`, `206 bytes=4882432-`, consoleErrors 0.
- Origin check: `curl -H "Range: bytes=0-99"` on a real talk returned `206 Partial Content`, `Content-Range: bytes 0-99/67374986`, `Accept-Ranges: bytes`. Origin range support for MP3 is confirmed.
- LAN server restarted at 08:25 UTC on this code. Log: data/logs/local-server-6.log. Books generation 2 is still served. Its scheduled rescan started at boot because six hours had passed since 02:02 UTC. The audio initial scan started at 08:26:03 UTC.

### Audio initial scan

- Restarted at 08:26 UTC on the basics-only code. Its crawl reads listing and artist pages only, so it does not wait on MP3 bytes. Log: data/logs/local-server-6.log.
- Earlier scans probed each MP3 and never published (see below).
- The background task was stopped with SIGTERM at 07:48 UTC by its 30-minute limit. The scan was abandoned with nothing published. Restarted at 07:48:38 UTC with a 2-hour limit, so the scan is cut off at about 09:48 UTC if it has not published. Log: data/logs/local-server-5.log.

## End-of-file investigation (12 candidates)

- Ashin-PonnyarNanda-ChiTineChoLoteKyoeOhatSoe.pdf: `%%EOF` is 4091 bytes from the end. The probe only reads the last 1 KiB, so this is a probe false negative. One real book is missing from the catalog.
- The other 11: no `%%EOF` in the last 16 KiB. Bhaddanta-Tilokarbhivamsa-PahtamagyiGrade-Exam-Question-2005.pdf (917,504 bytes) was fetched in full: no `%%EOF` and no `startxref`, so it is truncated or corrupt at the origin.
- Decision: keep the 1 KiB probe window. Widening it would not change existing fingerprints, but it would need a code change after the acceptance scan and another full re-index. Recorded as a known gap.

## Feature status

- Passing: theme, language, cache, download, catalog, index, api, audio.
- Open: reader (fixture scans pass; real scanned PDFs from the index are not yet opened in-app; needs a physical mobile device).

## Serving

- Stopped at 10:42:36 UTC when its background task (bze570yr3) reached the 2-hour limit. Nothing is served on the LAN until it runs again. Start it with `npm run local` in a terminal the user controls. When running, it serves http://192.168.1.106:8080 and https://192.168.1.106:8443 on the LAN and http://127.0.0.1:8080 and https://127.0.0.1:8443 on this Mac.
- CA certificate for other devices: http://192.168.1.106:8080/tls/ca.crt. Install it on each device before the HTTPS address is trusted. The LAN IP is part of the certificate, so a different IP needs new certificates.
- Books: catalog generation 2 (2439 books) is served. A rescan started at 08:42:45 UTC on restart. Check data/logs/local-server-7.log for its result.
- Audio: generation 1 published at 08:53:14 UTC (29050 links from 414 pages, 0 failed). Each catalog rescans every 6 hours after it publishes. Log: data/logs/local-server-7.log.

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
- Audio has no content check. A file that changes at the origin is served as it now is, and its revision does not change. Audio scans read listing and artist pages only.
- WMA and MP4 links are not indexed. The earlier scan skipped 1506 WMA and 16235 MP4 links.
- The LAN server runs as a background task with a time limit (30 minutes by default, 2 hours at most). The current server (task bze570yr3) started at 08:42 UTC with the 2-hour limit, so it stops at about 10:42 UTC unless it runs under a process the user controls (for example tmux or launchd).
- The Firestore emulator exports only on exit, and the shutdowns at 08:42:26 and 10:42:36 UTC both wrote no export (data/firestore/firestore_export is still from 06:59 UTC). Audio generation 1 (08:53) and books generation 3 (09:26) are lost, and the next start re-indexes from the 06:59 export. Not fixed. Options: export through the emulator before stopping, or make SIGINT reach the Java emulator process.
- A transient failure on any audio listing page blocks audio publication until a clean scan. The first audio generation took about 10 minutes after restart.
- The audio list is flat, sorted by title. Grouping by artist is not built.
- The export status message from a download stays visible over the reader and player until dismissed.

## Next feature

reader: open real scanned and text PDFs from the index in the app, and page and zoom on a physical device.
