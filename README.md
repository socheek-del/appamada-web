# Appamāda Web · appamada-web

Build a responsive TypeScript and React progressive web app with static assets deployable to Firebase Hosting from GitHub. This repository also owns the [shared catalog contract and acceptance criteria](BLUEPRINT.md). Keep the catalog publisher, Firebase configuration and UI in distinct directories with independent CI jobs. See the [backend backlog](BACKEND-TODO.md) for task dependencies and acceptance checks.

## Screens and navigation

Use linkable teacher, series and item routes with stable IDs. Browser back restores filters and position. Phone widths use one column. On wide screens a filter sidebar and results column leave room for long Burmese titles. Put the player on a persistent app-level surface so navigating to a teacher preserves playback. Provide keyboard-operable transport and seek controls, accessible headings, visible focus and a skip link. Target WCAG 2.2 AA for the interface. [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

## Reader, players and storage

| Area | Proposed behavior |
| --- | --- |
| PDF | Bundle PDF.js and its worker with the app. Render visible pages, expose the text and accessibility layers when available, provide page entry, zoom, search for text PDFs and a bookmark list. Use the same viewer for remote and saved documents. [PDF.js](https://mozilla.github.io/pdf.js/) |
| Audio and video | Use native HTML media elements with accessible controls, track selection and caption tracks when supplied. Prefer direct HTTPS streaming with validated browser codecs. Persist position on pause, periodically during play and when the page hides. |
| Offline | A service worker caches the versioned app shell and reader resources. Store library records in IndexedDB. Stream file chunks into browser-managed storage, using OPFS where supported. Serve saved media through a same-origin route that honors range requests for seeking. Avoid buffering whole videos in memory. |
| Storage limits | Estimate available space before a transfer, request persistent storage where supported, and reconcile stored records with actual files at launch. If browser cleanup removes a file, show Download again. State that closing the tab can interrupt an active transfer. [Browser storage behavior](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria) |

Before accepting a source, test from the deployed web origin. An audio or video element may stream a URL that browser scripts cannot read for offline storage. PDF.js also needs readable bytes. Test redirects, CORS and range responses with Safari, Chromium and Firefox. Resolve failures with an owner-configured origin header or approved alternate endpoint. Link to the source page while an asset is unavailable and keep that asset visible in the release exception report. [PDF.js cross-origin guidance](https://github.com/mozilla/pdf.js/wiki/Frequently-Asked-Questions)

## Build and delivery

Pull requests run lint, type checks, unit and contract tests, accessibility checks and browser journeys on Linux. Use an isolated Firebase preview channel for trusted previews. Test refreshing a deep link and cold-starting the installed app offline. Test interrupted large downloads, storage eviction, keyboard-only operation, and Burmese labels at 200% zoom. Protected main deploys the verified static build to Firebase Hosting. Retain the previous hosting release and test app-shell compatibility with the prior catalog. Catalog publication is a separate reviewed workflow. [Firebase Hosting GitHub integration](https://firebase.google.com/docs/hosting/github-integration)

## Implementation order

Use the Mobbin MCP for screen and flow design decisions and cite the references in the design issue or PR. [Shared design research workflow](IMPLEMENTATION.md#design-research--web-ios-and-android)

Start in parallel and track pending integrations using the [handoff protocol](COORDINATION.md).

1. Follow the [shared runbook](IMPLEMENTATION.md) sections 0–3 first. Publish the source inventory, contract fixtures, and staging snapshots. Use a local static fixture origin for deterministic browser tests.
2. Implement the versioned shell, locale routes and direct deep-link reloads before adding app installation. Persist the browser library independently of the catalog cache so an app update preserves user data.
3. Add PDF.js with a pinned worker and accessible text layer, then audio and video. Exercise ranged seeks on direct remote URLs and offline same-origin responses.
4. Build a streaming download writer with feature-detected storage. Test cross-origin reads from the deployed origin, browser eviction and page close. Expose stream-only or unavailable status precisely when the original host blocks in-app saves. Track this in source coverage.
5. Exercise Safari, Chromium and Firefox, including narrow mobile widths and keyboard-only routes. Verify production and preview deployments use their own Firebase environment. Record a rollback rehearsal before promotion.
