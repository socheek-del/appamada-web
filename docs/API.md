# Catalog API

The API uses the SQLite catalog created by the indexer. Start it locally with:

```sh
python3 -m catalog.server --db data/catalog.sqlite3 --host 127.0.0.1 --port 8000
```

`GET /healthz` returns `{"status":"ok","apiVersion":"v1"}`. The catalog routes use JSON except for PDF bodies:

| Route | Result |
| --- | --- |
| `GET /v1/books?limit=50&cursor=…&q=…` | Stable title and ID ordering, a signed next cursor, and optional partial title, author or spelling-variant search. Page size is 1–100. |
| `GET /v1/books/{bookId}` | Book language, source attribution, variants and verified assets with immutable revision paths. |
| `GET /v1/assets/{assetId}/revisions/{revision}/pdf` | Inline PDF stream with `ETag`, `Accept-Ranges`, `Content-Length` and revision headers. Add `?download=1` for an attachment filename. |
| `POST /v1/book-reports` | Stores a report for a book, asset revision and supported issue category. |

Example list response:

```json
{
  "items": [{
    "id": "demo-multipart",
    "title": "The Long Meditation Practice Guide",
    "author": null,
    "language": "en",
    "status": "published",
    "sourcePage": "https://www.dhammadownload.com/demo/",
    "sourcePages": ["https://www.dhammadownload.com/demo/"],
    "variants": [],
    "assets": [{
      "id": "demo-part-one",
      "label": "Part 1",
      "revision": "demo-v1",
      "filename": "The Long Meditation Practice Guide.pdf",
      "pdfPath": "/v1/assets/demo-part-one/revisions/demo-v1/pdf",
      "byteLength": 1129,
      "verified": true
    }]
  }],
  "nextCursor": null
}
```

## Local smoke example

This starts the fixture PDF server and seeds a disposable API database. Run each command in its own terminal:

```sh
python3 -m http.server 8800 --directory fixtures/api
```

```sh
python3 scripts/seed-demo-catalog.py --db /tmp/appamada-api-smoke.sqlite3
APPAMADA_ASSET_HOSTS=127.0.0.1 APPAMADA_WEB_ORIGIN=http://127.0.0.1:4173 \
  python3 -m catalog.server --db /tmp/appamada-api-smoke.sqlite3 --port 8000
```

```sh
curl -fsS http://127.0.0.1:8000/healthz
curl -fsS 'http://127.0.0.1:8000/v1/books?limit=2'
curl -fsS -H 'Range: bytes=0-127' \
  http://127.0.0.1:8000/v1/assets/demo-part-one/revisions/demo-v1/pdf -o /tmp/sample-range.pdf
curl -fsS -X POST http://127.0.0.1:8000/v1/book-reports \
  -H 'Content-Type: application/json' \
  -d '{"bookId":"demo-multipart","assetId":"demo-part-one","revision":"demo-v1","issue":"missing-pages"}'
```

An out-of-range request returns 416. Unknown books and assets return 404; withdrawn books return 410. A cursor cannot be reused with another query or page size. The API never serves bytes under a stale revision and refuses unapproved asset hosts.
