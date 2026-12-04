# Appamāda for the web

This repository owns the [book catalog and API blueprint](BLUEPRINT.md), the [indexing backlog](BACKEND-TODO.md) and the browser reader. Start the replacement with the indexer.

Fetch the list from the configured API origin. Cache the app shell for offline startup and store viewed-book metadata in IndexedDB. Stream each PDF into origin-private storage, with a Cache Storage fallback where supported. Commit its revision to the offline index after verification and recover orphaned partials on startup.

Build custom reader controls around [Mozilla PDF.js](https://mozilla.github.io/pdf.js/). Package the worker with the app, render visible pages with a small prefetch window, and keep the text layer for selectable text where available. Read cached bytes locally. For Download use the browser file picker where supported, with a user-initiated browser download fallback. Honor the browser's download-location preference.

Run `./init.sh` to check the backlog, API/indexer integration suite, client tests and production build. CI runs this same entry point. Follow [the build order](IMPLEMENTATION.md), the [API examples](docs/API.md) and the [deployment runbook](docs/DEPLOYMENT.md).

Run `python3 -m pip install -r requirements-dev.txt`, `python3 -m playwright install chromium`, then `python3 scripts/run-browser-acceptance.py` for the clean end-to-end browser journey. It starts disposable local API, PDF fixture and preview servers.

Open Settings from Books or the reader to choose System, Light or Dark appearance and System, English or မြန်မာ interface language. Apply preferences immediately and persist them locally for offline use.

Use the [shared visual and typography guide](DESIGN-RESEARCH.md) for native controls, monochrome themes and scalable English and Burmese text.
