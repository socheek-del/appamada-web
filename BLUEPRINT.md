# Appamāda book library

A reader opens Appamāda, finds a Burmese or English book in a list, and chooses View or Download. Dhamma Download supplies the books. Appamāda maintains the catalog and serves it to the web, iOS and Android clients through one API. This document defines the replacement product. The repositories start from this blueprint.

## Ownership and data flow

The web repository owns the scheduled indexer, database migrations, HTTP service, API fixtures and browser client. Each native repository owns its own reader, cache and export implementation. Proposed first deployment uses a scheduled worker and a catalog API backed by managed PostgreSQL. Deploy the browser bundle to GitHub Pages using the build and deploy jobs from socheek-del/life. Configure the browser with the deployed API origin. The catalog API, database and scheduled indexer run separately. [Reference deployment workflow](https://github.com/socheek-del/life/blob/main/.github/workflows/deploy.yml)

## Index all discoverable books

Start from the [home page](https://dhammadownload.com/) and both eBook language directories. Traverse internal HTML pages, including teacher pages, mixed-media pages and pagination, until the frontier is exhausted. Collect linked PDFs even outside the eBook directories. Resolve relative URLs and redirects, handle escaped paths, mixed-case extensions and extensionless PDF responses. Keep Unicode source labels and page attribution. Track linked external document hosts for review and add verified asset hosts to the worker allowlist.

Persist a durable frontier per run with visited URLs, attempts and failure reasons. Respect robots directives, use bounded concurrency and back off on server errors. Recheck with validators where available. Upsert observations so retries and overlapping runs preserve identity. A partial crawl may add verified books but cannot withdraw missing ones. Confirm absence on consecutive complete crawls before withdrawal. Keep historical IDs.

| Record | Fields and identity |
| --- | --- |
| Book | Opaque stable ID, display title, optional author, language or unknown, publication status |
| PDF asset | Stable asset ID, book ID, part label/order, source and final URLs, byte length, validators, content revision |
| Observation | Source page, original label and link, asset ID, first/last seen run |
| Crawl run | Seeds, frontier state, completed pages, PDF candidates, indexed assets, duplicate links, unresolved and failed URLs |

Use canonical URL aliases and verified byte digests to reconcile repeated links. Preserve separate editions, translations and volumes. Use source grouping for multi-part books and separate records when grouping is uncertain. Track each candidate through verification, reconciliation or an explicit exception. Publish coverage by language and section with each complete run. A fixed sample count cannot establish coverage.

## HTTP contract for all three clients

| Request | Behavior |
| --- | --- |
| GET /v1/books?limit=50&cursor=… | Returns books in stable title/ID order and an opaque nextCursor (null at end). An optional q matches partial titles, authors and recorded spelling variants across the catalog. Bind the cursor to the query and catalog snapshot for consistent paging. |
| GET /v1/books/{id} | Returns book metadata, source-page attribution and ordered PDF assets. Return 404 for an unknown ID and 410 for a withdrawn book. |
| GET /v1/assets/{id}/revisions/{rev}/pdf | Streams the indexed PDF inline with application/pdf, ETag and valid byte-range responses. Download uses the same revision and a safe suggested filename. |
| POST /v1/book-reports | Accept book ID, asset ID, revision and issue category (broken file, wrong volume or missing pages). Persist the report for maintainer review and return 201 on receipt. |

Example item in a list response (illustrative data):

```json
{"items":[{"id":"b1","title":"Sample book","author":null,"language":"my","sourcePage":"https://dhammadownload.com/","assets":[{"id":"a1","label":null,"revision":"r1","filename":"sample.pdf","pdfPath":"/v1/assets/a1/revisions/r1/pdf"}]}],"nextCursor":null}
```

Clients resolve pdfPath against the API origin. The service looks up the indexed URL by asset ID and validates redirects against approved hosts. Stream from origin on demand, with optional bounded server caching. Never serve changed bytes under an old revision. Return a revision-unavailable error and refresh metadata when the origin changes. Configure browser CORS for the app origin, Range and exposed response headers. Test malformed cursors (400), invalid ranges (416), unavailable upstream files (502/503) and retry. The database remains available for browsing during a source outage.

## Finding and returning to books

Order the home screen as Search, Continue reading when a book has been opened, then Books. Search the full catalog by Burmese or English title and author. Display source spellings and the known book language. Persist the last-read asset, revision and page locally so a cached volume reopens in one tap offline.

Offer direct page entry for every PDF and a contents menu when an embedded outline exists. Show Available offline only for verified local files. Settings shows PDF cache size and lets readers clear the cache while retaining reading positions and exported copies. Make Report a problem reachable from each book and the reader, including when a file fails to open. Confirm receipt after the service accepts a report.

## Theme and interface language

Provide a Settings control on Books and in the reader toolbar. Both preferences default to System, take effect immediately and persist on the device or browser profile. Returning from Settings restores the list position or the open book, page and zoom.

**Appearance.** Offer System, Light and Dark. System follows live device appearance changes. Use white surfaces with near-black text in Light and near-black surfaces with off-white text in Dark. Use an inverse monochrome fill for the primary action and neutral grays for secondary text and dividers. Keep text, focus rings and selected controls legible in both. Theme the reader toolbar and surrounding canvas. Render the PDF in its original colors, including scans.

**Language.** Offer System, English and မြန်မာ. Display the two language names in their own scripts in either locale. System uses the first supported language in the device or browser preference order, with English as fallback. Bundle both translations for offline switching, including actions, empty states, transfer errors and accessibility labels. Keep original book titles, author names and PDF text in their source language. The interface language applies across the full catalog.

Use the [shared visual and typography guide](DESIGN-RESEARCH.md) for native controls, text scaling and motion on each platform.

## Reader and file ownership

View opens an embedded reader with a title, back control, page indicator, paging and zoom. Start a complete app-private cache fill on view. Stage incomplete transfers separately, verify length and PDF validity, then atomically publish by asset ID and revision. Coalesce concurrent reads. Save enough book metadata locally to find and reopen viewed books offline. If storage fills, keep the catalog usable and show a retryable cache error. Evict least recently used inactive entries under storage pressure. Offline availability lasts while the complete copy remains cached.

Download is an explicit export. Use complete cached bytes when available, otherwise fetch the selected revision. Present the platform save flow. Cancellation leaves the private copy and any existing user file intact. A successful export survives app-cache eviction. Viewing alone never creates a file in Downloads.

## Release acceptance

From a clean device, browse past the first API page, read a large scanned Burmese PDF and a text PDF, zoom, rotate or resize, return to the list and retain position. Disable networking, restart and reopen a fully cached book. Cancel a save, complete a second save, clear the app cache and open the exported file independently. Verify readable Myanmar line wrapping and keyboard or screen-reader access to both actions. Exercise empty catalog, source outage, partial transfer and changed revision on each client.
