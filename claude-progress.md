# Current verified state

Repository root is appamada-web. All 13 implementation targets in `feature_list.json` are complete and marked passing with evidence. `./init.sh` passes locally, and the full browser acceptance entry point passes locally. The latest GitHub browser run exposed a harness cleanup hang after the suite had printed success; a process-group cleanup fix now passes locally and awaits a fresh CI run.

## Session record · 2026-12-04

First unfinished feature is index. Capture representative source fixtures and implement resumable discovery.

Removed the prototype and its build targets. The main workflow runs ./init.sh for this blueprint-only baseline. Application builds resume with the first implementation target.

Added theme and interface language to the blueprint and feature checks. Both await client implementation. Verified the updated backlog with ./init.sh.

Added search, continue reading, cache controls, page navigation and book reports to the v1 backlog. Verified feature-list structure with ./init.sh. User journeys await implementation.

Specified platform-native UI, monochrome themes and text-scaling acceptance. Verified the feature backlog with ./init.sh. Visual acceptance awaits the first screens.

Documented the GitHub Pages deployment structure from socheek-del/life for the first web client build. Verified the blueprint baseline with ./init.sh.

## Session record · 2026-12-04 (implementation and acceptance)

Completed the 13 web features in `feature_list.json` in the repository build order. Each feature now has reproducible evidence in the backlog.

### Index and API

- `./init.sh` runs the Python, JavaScript and production-build checks. The latest run passed 17 Python tests (16 passed; the PostgreSQL integration test was skipped locally), 4 JavaScript tests and the Vite production build.
- `tests/test_indexer.py` exercises bounded and resumable discovery, repeated fixture crawls with stable asset IDs, interrupted runs, duplicate redirect aliases, false-positive cleanup, durable candidate retries, Unicode URL normalization and coverage publication.
- Live crawl `ff612107-15d3-4192-91aa-afd58f5ae8fe` traversed 823 source pages, examined 5,845 PDF candidates and indexed 2,461 assets. It recorded 661 duplicate links and coverage across 205 sections: Myanmar 2,296 books/2,346 assets, English 78/79, and unknown language 34/36.
- The live run is `partial` with 19 failed source pages and 56 failed candidate observations representing 27 distinct PDF URLs. All are in the coverage exceptions; there are no pending candidate checks. The source host also returned 403/404 responses for unavailable media pages and some candidate PDFs could not be verified.
- A temporary WSGI API smoke check exercised `/healthz`, search, detail and PDF byte ranges against real English and Myanmar records. Both PDF requests returned `206` with the `%PDF-` signature.

### Browser features

- `/Users/thethtun/Downloads/my_books/venv/bin/python scripts/run-browser-acceptance.py` passed against the local API and Vite preview. It checks 122 books across pages; list-position restore; English and Burmese search; text and image-only PDFs; multipart reading, page jump and outline navigation; settings in the reader; theme/language fallback; exact offline resume; interrupted cache retry and eviction; list/reader problem reports with retry; explicit export and independent PDF parsing; keyboard focus, reduced motion and a 720 CSS pixel layout.
- `APPAMADA_DATABASE_URL=... APPAMADA_WEB_ORIGIN=... APPAMADA_CURSOR_SECRET=... docker compose config -q` passed. The Docker daemon is unavailable in this environment, so the container stack could not be started locally.

### Remaining checks and next action

- `tests/test_postgres.py` is enabled in `.github/workflows/verify.yml` against PostgreSQL 16. It remains the one local skip because `APPAMADA_TEST_DATABASE_URL` is not configured; inspect the main-branch Actions run after pushing and fix any CI failures.
- GitHub Pages deployment is gated on the repository variable `APPAMADA_API_ORIGIN`; the API and managed PostgreSQL endpoint are deployment-specific. Inspect the Pages workflow result after the push. If the variable is absent, deployment stays skipped as documented in `docs/DEPLOYMENT.md`.
- Stage the feature evidence and progress record, commit the verified implementation, push directly to `main`, and monitor the resulting workflow runs.

## Main-branch CI follow-up · 2026-12-04

- Pushed `62472df` to `main`. GitHub Actions started the verification workflow; its PostgreSQL integration test exposed SQLite-only `COLLATE NOCASE` in the catalog ordering query (the endpoint returned 503 on PostgreSQL).
- Replaced that collation with portable `LOWER(title)` ordering. After the fix, `./init.sh` passed locally (17 Python tests: 16 passed and 1 PostgreSQL integration skip, plus 4 JavaScript tests and production build) and `/Users/thethtun/Downloads/my_books/venv/bin/python scripts/run-browser-acceptance.py` passed.
- The Pages workflow was skipped because the repository variable `APPAMADA_API_ORIGIN` is unset. The client is ready to publish once a public API origin and managed database deployment are configured.
- Next: commit and push the PostgreSQL fix, then inspect the new verification run and update this record with its result.

## CI runner compatibility · 2026-12-04

- On commit `d475ad6`, all 17 Python tests passed in GitHub Actions, including the PostgreSQL integration test, and the 4 JavaScript tests and production build passed.
- Browser setup then failed because `ubuntu-latest` resolved to Ubuntu 26.04, which the pinned Playwright 1.58.0 does not support for `install --with-deps`.
- Pinned the verification job to `ubuntu-24.04`, the supported runner for the current Playwright version. Local browser acceptance still passes; the new main-branch run must confirm CI browser installation and acceptance.

## Browser acceptance timeout follow-up · 2026-12-04

- GitHub Actions on `d1e2284` passed `./init.sh` with all 17 Python tests against PostgreSQL 16, all 4 JavaScript tests, and the production build. Chromium installation succeeded; the browser acceptance step remained active for more than nine minutes, while GitHub did not expose logs until the job completes.
- The same full browser suite passes locally. Bounded the exported-PDF validation and service-worker readiness wait, and set a 10-minute limit on the browser acceptance workflow step.
- Added the successful PostgreSQL 16 CI run to API feature evidence. Next: commit and push these harness limits, then inspect the new run for a completion or a specific browser failure.

## Browser harness cleanup follow-up · 2026-12-04

- GitHub Actions run `47370892342` on `36c59d9` showed the browser suite printing its success message after about 11 seconds, then timing out ten minutes later. The stall was in `scripts/run-browser-acceptance.py` cleanup: Vite was launched through the `npm` wrapper, and its child process kept the wrapper's output pipe open after the wrapper was terminated.
- Changed the harness to start each server in its own process group, terminate the whole group with bounded waits, and launch Vite's CLI directly through Node. The local command `/Users/thethtun/Downloads/my_books/venv/bin/python scripts/run-browser-acceptance.py` now exits 0 after printing the acceptance success message.
- Next: commit and push this cleanup fix, then verify the replacement main-branch run completes successfully and record the run here and in `feature_list.json`.
