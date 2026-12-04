# Web and catalog deployment

## Cloudflare Workers, D1 and scheduled indexing

The Cloudflare deployment serves the Vite application as Worker static assets, routes `/healthz` and `/v1/*` to the Python catalog Worker, and stores the indexed catalog in D1. GitHub Actions runs the resumable Python crawler once per day and applies only changed catalog rows to D1. The initial catalog import is done once from the local SQLite index.

### Initial setup

Install Node.js, Python 3.13, `uv` 0.13.5 and Wrangler access for the target Cloudflare account. Authenticate Wrangler with a scoped API token that can edit Workers and D1 in the account. The account ID is recorded in `cloudflare/wrangler.jsonc`; the D1 database ID is written there when the database is created.

```sh
cd cloudflare
uv sync --locked --group dev --python 3.13
uv run pywrangler d1 create appamada-catalog --config wrangler.jsonc
```

Copy the database UUID printed by Wrangler into `cloudflare/wrangler.jsonc` as `d1_databases[0].database_id`, then apply the schema and import the local index from the repository root:

```sh
uv run pywrangler d1 migrations apply appamada-catalog --remote --config wrangler.jsonc
cd ..
python3 scripts/sync-catalog-d1.py --source data/verified-catalog.sqlite3 --output /tmp/appamada-d1-seed.sql
cd cloudflare
uv run pywrangler d1 execute appamada-catalog --remote --file /tmp/appamada-d1-seed.sql --config wrangler.jsonc
```

Build and publish the site and API:

```sh
cd ..
npm ci
npm run build
cd cloudflare
uv run pywrangler deploy --config wrangler.jsonc
```

Wrangler prints the `workers.dev` URL. Check that the home page loads, `/healthz` returns `{"status":"ok"}`, and `/v1/books?limit=1` returns a book.

### GitHub Actions

For deploy-on-push and daily indexing, add the following repository configuration in GitHub Settings → Secrets and variables → Actions:

- Secret `CLOUDFLARE_API_TOKEN`: a scoped Cloudflare API token with Workers Scripts Edit and D1 Edit for the target account.
- Variable `CLOUDFLARE_DEPLOY_ENABLED`: `true` to enable Cloudflare deployment and scheduled indexing.
- Optional variable `APPAMADA_CLOUDFLARE_URL`: the published site URL, used by the deploy workflow for its smoke check.

The daily workflow exports D1 to a temporary SQLite database, resumes the existing crawler, and uploads only the changed rows. It has a six-hour job limit to match the full resumable crawl. It does not commit catalog data into the repository.

### Free tier limits

The app uses Cloudflare Workers and D1 without provisioning a paid Cloudflare plan. Current free-plan quotas include 100,000 Worker requests per day, a 10 ms CPU limit per Worker request, 5 million D1 rows read per day, 100,000 D1 rows written per day, and 500 MB per D1 database. Static asset requests have no per-request charge. Quotas and product terms can change; see the [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) and [static asset billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) pages. Monitor D1 reads and Worker CPU if usage grows.

## Container deployment

The container stack runs the WSGI API and periodic crawler against the same PostgreSQL database. The image uses Gunicorn as its WSGI server. Set the connection URL from your database provider, then start both services with Docker Compose:

```sh
export APPAMADA_WEB_ORIGIN=https://appamada.example
export APPAMADA_DATABASE_URL='postgresql://user:password@host:5432/appamada?sslmode=require'
export APPAMADA_CURSOR_SECRET="$(openssl rand -hex 32)"
docker compose up --build -d
docker compose logs -f api indexer
```

The API listens on port 8000 by default. Put it behind the deployment's TLS reverse proxy and point the web app at its HTTPS origin. Set `APPAMADA_API_PORT` to change the host port. Set `APPAMADA_INDEX_INTERVAL_HOURS` and `APPAMADA_CRAWL_DELAY` to tune the scheduled scan. The indexer writes each crawl report, including coverage and unresolved source exceptions, to its container log and resumes an interrupted crawl after restart. SQLite remains available for local fixture testing; production migrations are applied automatically to PostgreSQL.

Use the managed database provider's backup and recovery controls for the live catalog. To approve an external PDF host for API delivery, set `APPAMADA_APPROVED_ASSET_HOSTS` to a comma-separated list of reviewed hostnames and restart the indexer. Only verified hosts are added to the API allowlist.
