from __future__ import annotations

import unittest

from catalog.db import PgConnection, _postgres_migration


class DatabaseDialectTests(unittest.TestCase):
    def test_postgres_query_adapter_preserves_regular_inserts(self):
        self.assertEqual(
            PgConnection._adapt("INSERT OR IGNORE INTO t(a,b) VALUES(?,?)"),
            "INSERT INTO t(a,b) VALUES(%s,%s) ON CONFLICT DO NOTHING",
        )
        self.assertEqual(
            PgConnection._adapt("INSERT INTO t(a) VALUES(?)"),
            "INSERT INTO t(a) VALUES(%s)",
        )
        self.assertIn(
            "GREATEST(external_hosts.approved,excluded.approved)",
            PgConnection._adapt("UPDATE t SET x=MAX(external_hosts.approved,excluded.approved) WHERE id=?"),
        )

    def test_postgres_migration_converts_sqlite_types(self):
        script = _postgres_migration("""
            CREATE TABLE example (id INTEGER PRIMARY KEY AUTOINCREMENT, byte_length INTEGER,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                next_attempt_at TEXT);
        """)
        self.assertIn("id BIGSERIAL PRIMARY KEY", script)
        self.assertIn("byte_length BIGINT", script)
        self.assertIn("created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP", script)
        self.assertIn("next_attempt_at TIMESTAMPTZ", script)


if __name__ == "__main__":
    unittest.main()
