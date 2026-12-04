from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator


MIGRATIONS_DIR = Path(__file__).resolve().parent.parent / "migrations"


class PgRow(dict):
    """A mapping row that also supports SQLite's positional access pattern."""

    def __getitem__(self, key):
        if isinstance(key, int):
            return tuple(self.values())[key]
        return super().__getitem__(key)


class PgCursor:
    def __init__(self, cursor):
        self._cursor = cursor

    @property
    def rowcount(self):
        return self._cursor.rowcount

    @property
    def lastrowid(self):
        return None

    def fetchone(self):
        row = self._cursor.fetchone()
        return PgRow(row) if row is not None else None

    def fetchall(self):
        return [PgRow(row) for row in self._cursor.fetchall()]

    def __iter__(self):
        for row in self._cursor:
            yield PgRow(row)


class PgConnection:
    is_postgres = True

    def __init__(self, connection):
        self._connection = connection

    @staticmethod
    def _adapt(sql: str) -> str:
        ignore_conflict = bool(re.search(r"\bINSERT\s+OR\s+IGNORE\s+INTO\b", sql, flags=re.I))
        sql = re.sub(r"\bINSERT\s+OR\s+IGNORE\s+INTO\b", "INSERT INTO", sql, flags=re.I)
        sql = re.sub(r"MAX\(\s*external_hosts\.approved\s*,\s*excluded\.approved\s*\)",
                     "GREATEST(external_hosts.approved,excluded.approved)", sql, flags=re.I)
        if ignore_conflict and "ON CONFLICT" not in sql.upper():
            sql = sql.rstrip().rstrip(";") + " ON CONFLICT DO NOTHING"
        return sql.replace("?", "%s")

    def execute(self, sql: str, parameters=()):
        return PgCursor(self._connection.execute(self._adapt(sql), parameters))

    def executescript(self, script: str):
        for statement in script.split(";"):
            if statement.strip():
                self.execute(statement)

    def commit(self):
        self._connection.commit()

    def rollback(self):
        self._connection.rollback()

    def close(self):
        self._connection.close()


def stable_id(prefix: str, value: str) -> str:
    return f"{prefix}_{hashlib.sha256(value.encode('utf-8')).hexdigest()[:24]}"


def connect(path: str | Path):
    database_url = str(path)
    if database_url.startswith(("postgres://", "postgresql://")):
        try:
            import psycopg
            from psycopg.rows import dict_row
        except ImportError as error:
            raise RuntimeError("PostgreSQL support requires psycopg; install requirements.txt") from error
        return PgConnection(psycopg.connect(database_url, row_factory=dict_row, connect_timeout=15))
    db_path = Path(path)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(db_path, timeout=30)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA journal_mode = WAL")
    connection.execute("PRAGMA busy_timeout = 30000")
    return connection


def is_database_error(error: Exception) -> bool:
    if isinstance(error, sqlite3.Error):
        return True
    return type(error).__module__.startswith("psycopg")


def _postgres_migration(script: str) -> str:
    script = re.sub(r"\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b", "BIGSERIAL PRIMARY KEY", script, flags=re.I)
    script = re.sub(r"\bTEXT\s+NOT\s+NULL\s+DEFAULT\s+CURRENT_TIMESTAMP\b", "TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP", script, flags=re.I)
    script = re.sub(r"\bbyte_length\s+INTEGER\b", "byte_length BIGINT", script, flags=re.I)
    script = re.sub(r"\bnext_attempt_at\s+TEXT\b", "next_attempt_at TIMESTAMPTZ", script, flags=re.I)
    return script


def migrate(connection) -> None:
    if getattr(connection, "is_postgres", False):
        connection.execute("SELECT pg_advisory_xact_lock(1330661714, 1)")
    timestamp_type = "TIMESTAMPTZ" if getattr(connection, "is_postgres", False) else "TEXT"
    connection.execute(f"CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at {timestamp_type} NOT NULL DEFAULT CURRENT_TIMESTAMP)")
    applied = {row[0] for row in connection.execute("SELECT version FROM schema_migrations")}
    migrations = sorted(MIGRATIONS_DIR.glob("*.sql"))
    for migration in migrations:
        version = int(migration.name.split("_", 1)[0])
        if version in applied:
            continue
        script = migration.read_text(encoding="utf-8")
        if getattr(connection, "is_postgres", False):
            script = _postgres_migration(script)
        connection.executescript(script)
        connection.execute("INSERT INTO schema_migrations(version) VALUES (?)", (version,))
    connection.commit()


@contextmanager
def database(path: str | Path) -> Iterator[sqlite3.Connection | PgConnection]:
    connection = connect(path)
    try:
        migrate(connection)
        yield connection
        connection.commit()
    except BaseException:
        connection.rollback()
        raise
    finally:
        connection.close()


def new_run(connection, seeds: list[tuple[str, str]]) -> str:
    import uuid

    run_id = str(uuid.uuid4())
    connection.execute("INSERT INTO crawl_runs(id,status,seeds_json) VALUES(?, 'running', ?)", (run_id, json.dumps(seeds, ensure_ascii=False)))
    for url, language in seeds:
        connection.execute("INSERT OR IGNORE INTO frontier(run_id,url,language) VALUES(?,?,?)", (run_id, url, language))
    connection.commit()
    return run_id
