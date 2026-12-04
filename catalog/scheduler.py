from __future__ import annotations

import argparse
import fcntl
import json
import logging
import os
import signal
import threading
from pathlib import Path

from .db import database
from .indexer import Crawler, DEFAULT_SEEDS


def run_cycle(crawler: Crawler, seeds: list[tuple[str, str]] = DEFAULT_SEEDS) -> dict:
    """Resume an interrupted scan, or start a new full source scan."""
    with database(crawler.db_path) as db:
        active = db.execute(
            "SELECT id FROM crawl_runs WHERE status IN ('running','interrupted') ORDER BY started_at DESC LIMIT 1"
        ).fetchone()
        previous = db.execute(
            "SELECT id,indexed_assets FROM crawl_runs WHERE status='complete' ORDER BY finished_at DESC LIMIT 1"
        ).fetchone()
    run_id = active["id"] if active else crawler.start(seeds)
    logging.info("starting crawl run %s", run_id)
    report = crawler.resume(run_id)
    logging.info("crawl report: %s", json.dumps(report, ensure_ascii=False, default=str))
    if report["status"] != "complete":
        logging.error("ALERT: crawl %s ended %s with %s failed pages and %s unresolved PDFs",
                      run_id, report["status"], report["failed_urls"], report["unresolved_urls"])
    elif previous and previous["indexed_assets"] >= 20 and report["indexed_assets"] < previous["indexed_assets"] * 0.5:
        logging.error("ALERT: crawl %s indexed %s assets, less than half the previous complete run %s (%s assets)",
                      run_id, report["indexed_assets"], previous["id"], previous["indexed_assets"])
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="Run periodic Appamāda source crawls")
    parser.add_argument("--db", default=os.getenv("APPAMADA_DATABASE_URL", os.getenv("APPAMADA_DB_PATH", "data/catalog.sqlite3")))
    parser.add_argument("--interval-hours", type=float, default=24)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--delay", type=float, default=0.4)
    parser.add_argument("--approve-host", action="append", default=[host for host in os.getenv("APPAMADA_APPROVED_ASSET_HOSTS", "").split(",") if host.strip()])
    parser.add_argument("--full-digests", action="store_true")
    parser.add_argument("--run-once", action="store_true")
    args = parser.parse_args()
    if args.interval_hours <= 0:
        parser.error("--interval-hours must be greater than zero")

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    database_url = args.db.startswith(("postgres://", "postgresql://"))
    lock_path = Path(os.getenv("APPAMADA_INDEXER_LOCK_PATH", "/tmp/appamada-indexer.lock" if database_url else f"{args.db}.indexer.lock"))
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    stop = threading.Event()
    for signal_name in (signal.SIGINT, signal.SIGTERM):
        signal.signal(signal_name, lambda _signum, _frame: stop.set())

    with open(lock_path, "a", encoding="utf-8") as lock_file:
        try:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise SystemExit("Another Appamāda indexer already holds the catalog lock") from error
        crawler = Crawler(args.db, workers=args.workers, delay=args.delay,
                          allow_hosts=args.approve_host, full_digests=args.full_digests)
        while not stop.is_set():
            try:
                run_cycle(crawler)
            except Exception:
                logging.exception("ALERT: indexer cycle failed; an unfinished crawl will resume after retry")
                if args.run_once:
                    raise
                if stop.wait(min(60, args.interval_hours * 3600)):
                    break
                continue
            if args.run_once:
                break
            stop.wait(args.interval_hours * 3600)


if __name__ == "__main__":
    main()
