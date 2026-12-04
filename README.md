# Appamāda for web

The [book catalog blueprint](BLUEPRINT.md) governs the rewrite. Existing app code is the previous prototype. Start with the API-backed Books list, then implement View, private offline caching and Download.

## Reader and export

Render pages inside the app with Mozilla PDF.js, a custom toolbar and its text layer for selectable text. Cache complete PDFs and book metadata in IndexedDB, and cache the application shell for offline reload. Trigger a browser download on explicit user action; the browser controls the destination. Test offline reload and large scanned PDFs on mobile browsers. [PDF.js](https://mozilla.github.io/pdf.js/)

## Local development

Run `./init.sh` to verify the baseline. npm run dev

## Preferences

Expose theme and language in Settings from Books and the reader. Follow the appearance and language requirements in the shared blueprint.
