#!/usr/bin/env python3
"""Load a Wrangler D1 SQL export into a SQLite file for a scheduled crawl."""

from __future__ import annotations

import argparse
import sqlite3
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--sql", required=True, type=Path)
    parser.add_argument("--database", required=True, type=Path)
    args = parser.parse_args()
    args.database.parent.mkdir(parents=True, exist_ok=True)
    if args.database.exists():
        args.database.unlink()
    connection = sqlite3.connect(args.database)
    try:
        connection.executescript(args.sql.read_text(encoding="utf-8"))
        connection.commit()
        tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        required = {"books", "assets", "crawl_runs", "source_pages", "schema_migrations"}
        missing = required - tables
        if missing:
            raise SystemExit(f"D1 export is missing catalog tables: {', '.join(sorted(missing))}")
    finally:
        connection.close()
    print(f"Loaded D1 export into {args.database}.")


if __name__ == "__main__":
    main()
