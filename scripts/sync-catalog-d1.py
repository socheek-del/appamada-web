#!/usr/bin/env python3
"""Write a bounded SQL upsert delta from a crawled SQLite catalog for D1."""

from __future__ import annotations

import argparse
import sqlite3
from pathlib import Path


UPSERT_ORDER = (
    "schema_migrations", "books", "assets", "crawl_runs", "source_pages", "external_hosts",
    "book_variants", "observations", "url_aliases", "frontier", "pdf_candidates",
)
DELETE_ORDER = (
    "pdf_candidates", "frontier", "observations", "book_variants",
    "url_aliases", "assets", "books", "source_pages", "external_hosts", "crawl_runs",
)
LONG_TEXT_CHUNK = 40_000
MAX_STATEMENT = 95_000


def quote(value: object) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        return repr(value)
    if isinstance(value, bytes):
        return "X'" + value.hex() + "'"
    return "'" + str(value).replace("'", "''") + "'"


def table_rows(connection: sqlite3.Connection, table: str):
    info = connection.execute(f"PRAGMA table_info({table})").fetchall()
    columns = [row[1] for row in info]
    primary = [row[1] for row in sorted((row for row in info if row[5]), key=lambda row: row[5])]
    if not primary:
        raise ValueError(f"Table {table} has no primary key")
    rows = {}
    for row in connection.execute(f"SELECT * FROM {table}"):
        values = tuple(row)
        by_column = dict(zip(columns, values))
        key = tuple(by_column[column] for column in primary)
        rows[key] = by_column
    return columns, primary, rows


def key_clause(primary: list[str], key: tuple[object, ...]) -> str:
    return " AND ".join(f"{column}={quote(value)}" for column, value in zip(primary, key))


def statements_for_upsert(table: str, columns: list[str], primary: list[str], row: dict[str, object]):
    long_fields = {
        column: value for column, value in row.items()
        if isinstance(value, str) and len(value.encode("utf-8")) > LONG_TEXT_CHUNK
    }
    values = dict(row)
    for column in long_fields:
        values[column] = ""
    names = ",".join(columns)
    value_sql = ",".join(quote(values[column]) for column in columns)
    conflict = ",".join(primary)
    updates = ",".join(f"{column}=excluded.{column}" for column in columns if column not in primary)
    action = f"DO UPDATE SET {updates}" if updates else "DO NOTHING"
    statement = f"INSERT INTO {table}({names}) VALUES({value_sql}) ON CONFLICT({conflict}) {action};"
    if len(statement.encode("utf-8")) > MAX_STATEMENT:
        raise ValueError(f"D1 SQL statement exceeds {MAX_STATEMENT} bytes for {table}")
    yield statement
    if long_fields:
        key = tuple(row[column] for column in primary)
        where = key_clause(primary, key)
        for column, value in long_fields.items():
            encoded = value.encode("utf-8")
            offset = 0
            while offset < len(encoded):
                end = min(offset + LONG_TEXT_CHUNK, len(encoded))
                while end < len(encoded) and (encoded[end] & 0xC0) == 0x80:
                    end -= 1
                chunk = encoded[offset:end].decode("utf-8")
                statement = f"UPDATE {table} SET {column}=COALESCE({column},'') || {quote(chunk)} WHERE {where};"
                if len(statement.encode("utf-8")) > MAX_STATEMENT:
                    raise ValueError(f"D1 SQL statement exceeds {MAX_STATEMENT} bytes for {table}.{column}")
                yield statement
                offset = end


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", required=True, type=Path, help="SQLite database after the crawl")
    parser.add_argument("--baseline", type=Path, help="prior D1 export restored as SQLite; omit for an initial seed")
    parser.add_argument("--output", required=True, type=Path, help="SQL file consumed by `wrangler d1 execute --remote` ")
    args = parser.parse_args()
    source = sqlite3.connect(f"file:{args.source}?mode=ro", uri=True)
    source.row_factory = sqlite3.Row
    baseline = None
    if args.baseline:
        baseline = sqlite3.connect(f"file:{args.baseline}?mode=ro", uri=True)
        baseline.row_factory = sqlite3.Row

    args.output.parent.mkdir(parents=True, exist_ok=True)
    counts = {"upserted": 0, "deleted": 0, "chunks": 0}
    try:
        with args.output.open("w", encoding="utf-8", newline="\n") as output:
            output.write("-- Appamāda catalog synchronization generated from SQLite.\n")
            for table in UPSERT_ORDER:
                columns, primary, after = table_rows(source, table)
                before = {}
                if baseline:
                    _, _, before = table_rows(baseline, table)
                for key, row in after.items():
                    if key not in before or tuple(row[column] for column in columns) != tuple(before[key][column] for column in columns):
                        for statement in statements_for_upsert(table, columns, primary, row):
                            output.write(statement + "\n")
                            counts["chunks"] += int(statement.startswith("UPDATE "))
                        counts["upserted"] += 1
            if baseline:
                for table in DELETE_ORDER:
                    columns, primary, before = table_rows(baseline, table)
                    _, _, after = table_rows(source, table)
                    for key in before.keys() - after.keys():
                        statement = f"DELETE FROM {table} WHERE {key_clause(primary, key)};"
                        if len(statement.encode("utf-8")) > MAX_STATEMENT:
                            raise ValueError(f"D1 SQL statement exceeds {MAX_STATEMENT} bytes for {table}")
                        output.write(statement + "\n")
                        counts["deleted"] += 1
    finally:
        source.close()
        if baseline:
            baseline.close()
    print(f"Wrote D1 delta: {counts['upserted']} rows upserted, {counts['deleted']} deleted, {counts['chunks']} long-text chunks.")


if __name__ == "__main__":
    main()
