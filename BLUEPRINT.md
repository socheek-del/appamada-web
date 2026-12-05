# Appamāda book catalog

A reader opens Books, scans titles, and taps View to read a PDF. Each row shows the original title, author and language when known, with Download as a separate action. Use one scrolling list with natural Myanmar line wrapping, accessible action names that include the title, and a clear loading, empty or retry state. Preserve the list position on return. The reader gives the page the available space, with Back, page position, paging and zoom.

## Index before serving

The web repository owns a scheduled indexer, Firestore metadata database and read-only catalog API. Start at the English and Myanmar ebook indexes on dhammadownload.com and walk other reachable source pages for PDF links. Track listing, author, pagination and redirect links. Resolve relative and encoded URLs, restrict fetches to reviewed source hosts, bound concurrency and back off on errors. Verify PDF signatures for extensionless or mislabeled assets. Record unresolved links for review. Preserve source spelling and provenance, including the listing page and discovered URL.

Assign a stable book ID to each canonical PDF URL: the same URL keeps its ID across scans, and identical content at two URLs stays as two books. Index without downloading PDF bodies. Probe each PDF with two byte-range requests (the first and last 1 KiB), require a `%PDF-` header and an `%%EOF` marker, and fingerprint the total length, validators and both slices; the fingerprint sets the content revision. Revalidate with conditional requests and reuse the previous record on 304. The probe does not hash the whole file, so an in-place edit that keeps length, validators and both slices is not detected. Keep distinct volumes separate. Store title, optional author and language, canonical asset URL, revision, byte length, validators, source pages, first/last seen and availability. Change the revision when the fingerprint changes. A file that moves to a new URL is a new book, and the old URL is marked missing. Stage each scan, then publish a complete catalog generation atomically. A failed or partial scan retains the previous generation. Confirm missing assets on a subsequent successful scan before withdrawal. Report pages visited, unique PDFs, duplicates, failures and coverage by source section; reconcile every discovered candidate before claiming full coverage.

Index MP3 talks the same way. Walk the English and Myanmar audio listings and their artist pages for absolute `/MP3Library/*.mp3` links. Validate each file with one byte-range probe of its first 1 KiB, requiring an ID3 tag or an MPEG frame sync, and fingerprint the total length, validators and that slice. Store it with kind `audio`. WMA and MP4 links are not indexed. The audio fingerprint has no tail probe, so a change confined to the end of a file is not detected.

## Client contract · v1

- `GET /v1/books?limit=50&cursor=…` returns `{items, nextCursor}`. Each item has string fields `id`, `title`, `revision`, `contentUrl`, `sourcePage`, `kind` (`pdf` or `audio`) and nullable strings `author`, `language`. Use opaque cursors bound to a catalog generation, deterministic title/ID ordering, and null at the end. An expired cursor returns 410 and the client refreshes from page one.
- `GET /v1/books/{id}` returns one item or 404. `contentUrl` is an Appamāda HTTPS endpoint for that revision. The backend resolves the stored source URL and streams the PDF with application/pdf, length when known, and an ETag. Honor supported range requests or return the full representation. Audio streams as `audio/mpeg` and accepts one `bytes=` range: a satisfiable range returns 206 with `Content-Range`, and a start past the end returns 416. PDFs ignore Range. Return 503 for transient source failures and 410 for withdrawn revisions. Hosting must route API requests to the service and support large PDF responses. Catalog listing reads only the database.
- Exercise all clients against a shared example page with a Myanmar title, missing author, a second page, and an unavailable book. Verify stable pagination while a new generation publishes.

## Reading and saving

View fetches the selected revision once into private device storage. Commit a cache entry only after the complete PDF validates. Store enough metadata locally to find and reopen viewed books after offline relaunch. Reuse complete entries, coalesce concurrent requests, discard partial writes on interruption and retain the last readable revision until replacement succeeds. Device storage pressure can evict cached books. If a file is missing, offer retry when online.

Download is an explicit export. Reuse matching cached bytes or fetch the file, offer the platform save flow with a readable PDF filename, and report failure or cancellation accurately. Cache cleanup has no effect on exported files. Acceptance requires opening a book offline after relaunch, cancelling an export, saving a second copy and opening that copy independently after clearing app storage.

Play opens an audio item in-app with the platform player, streamed from its endpoint. Seeking issues byte-range requests, so the player never fetches a whole talk to reach a later position. Audio is not kept for offline use. Download saves the complete MP3 through the same export flow with a readable `.mp3` filename. Acceptance requires playing an indexed talk, seeking to a later position, and saving the file with bytes identical to the source.

## Appearance and language

Offer System (default), Light and Dark. Use warm neutrals, high-contrast text and one accent for actions. Follow live system changes in System mode. Apply appearance to app surfaces and reader controls while preserving original PDF colors.

Offer English and မြန်မာ under their own names. Initially follow the device language, falling back to English. Switch app-owned labels, errors, export feedback and accessibility text immediately while retaining source titles, PDF content and reading position. Bundle both translations. Expose Settings from Books and the reader and persist both choices locally for offline relaunch.
