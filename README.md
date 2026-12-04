# Appamāda for web

The [book catalog blueprint](BLUEPRINT.md) governs the rewrite. Existing app code is the previous prototype. Start with the API-backed Books list, then implement View, private offline caching and Download.

## Reader and export

Render pages inside the app with Mozilla PDF.js, a custom toolbar and its text layer for selectable text. Cache complete PDFs and book metadata in IndexedDB, and cache the application shell for offline reload. Trigger a browser download on explicit user action; the browser controls the destination. Test offline reload and large scanned PDFs on mobile browsers. [PDF.js](https://mozilla.github.io/pdf.js/)

## Local development

Run `./init.sh` to verify the baseline, then `npm run dev` for the Vite dev server. The dev server proxies `/v1` to `127.0.0.1:8080`, so run `npm run local` alongside it to serve catalog data.

### Serve the app on the local network

Requires Node.js, npm and Java 21 for the Firestore emulator used by `firebase-tools` (pinned to 14.27.0; newer releases require Java 21).

```sh
npm ci
npm run build      # writes dist/, required before npm run local
npm run local      # starts the Firestore emulator and serves on all interfaces
```

- `http://<LAN IP>:8080` serves the app over HTTP. `https://<LAN IP>:8443` serves it over HTTPS with a local certificate.
- Other devices download the local CA from `http://<LAN IP>:8080/tls/ca.crt`. Install and trust it before using HTTPS:
  - iOS: install the profile in Settings > General > VPN & Device Management, then enable full trust under Settings > General > About > Certificate Trust Settings.
  - macOS: open the file, add it to the System keychain and set it to Always Trust.
  - Android: install it as a CA certificate under Settings > Security (the menu path varies by version).
- macOS may ask whether to allow incoming connections for Node. Allow it, or other devices cannot connect.
- `scripts/make-certs.sh` detects the LAN address on en0, en1 or en2 and reissues the server certificate when it changes. Set `LAN_IP=<address>` if detection fails. The CA is reused, so devices that already trust it keep working.
- `npm run local` runs the first catalog index itself when none is published and reindexes every six hours. `/v1` returns `503 catalog_not_ready` until a scan publishes.
- `npm run index` runs one scan against the emulator and exits. Do not run it while `npm run local` is running: both use the emulator on port 8180 and `data/firestore`.

The Firestore emulator is local development storage, not production Firestore.

## Preferences

Expose theme and language in Settings from Books and the reader. Follow the appearance and language requirements in the shared blueprint.
