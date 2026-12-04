# Web and catalog deployment

## Catalog API and scheduled indexer

The container stack runs the WSGI API and periodic crawler against the same managed PostgreSQL database. The image uses Gunicorn as its WSGI server. Set the connection URL from your database provider, then start both services with Docker Compose:

```sh
export APPAMADA_WEB_ORIGIN=https://appamada.beanroti.com
export APPAMADA_DATABASE_URL='postgresql://user:password@host:5432/appamada?sslmode=require'
export APPAMADA_CURSOR_SECRET="$(openssl rand -hex 32)"
docker compose up --build -d
docker compose logs -f api indexer
```

The API listens on port 8000 by default. Put it behind the deployment's TLS reverse proxy and point the web app at its HTTPS origin. Set `APPAMADA_API_PORT` to change the host port. Set `APPAMADA_INDEX_INTERVAL_HOURS` and `APPAMADA_CRAWL_DELAY` to tune the scheduled scan. The indexer writes each crawl report, including coverage and unresolved source exceptions, to its container log and resumes an interrupted crawl after restart. SQLite remains available for local fixture testing; production migrations are applied automatically to PostgreSQL.

Use the managed database provider's backup and recovery controls for the live catalog. To approve an external PDF host for API delivery, set `APPAMADA_APPROVED_ASSET_HOSTS` to a comma-separated list of reviewed hostnames and restart the indexer. Only verified hosts are added to the API allowlist.

## GitHub Pages

The Pages workflow follows the repository's existing GitHub Pages pattern. Set the repository variable `APPAMADA_API_ORIGIN` to the public HTTPS API origin. The build and deploy jobs are skipped while that variable is missing, so Pages cannot publish a client that points at the wrong API. Once configured, the workflow builds `dist`, uploads the Pages artifact and deploys it to the `github-pages` environment. The repository's `public/CNAME` configures `appamada.beanroti.com`.

After configuring DNS, Pages and `APPAMADA_API_ORIGIN`, open the published URL, confirm `GET {API_ORIGIN}/healthz` succeeds, and verify the English and Myanmar books load from the API.
