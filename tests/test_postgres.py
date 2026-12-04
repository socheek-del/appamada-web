from __future__ import annotations

import io
import json
import os
import unittest

from catalog.api import CatalogApplication
from catalog.db import database


DATABASE_URL = os.getenv("APPAMADA_TEST_DATABASE_URL")


@unittest.skipUnless(DATABASE_URL, "PostgreSQL integration test needs APPAMADA_TEST_DATABASE_URL")
class PostgresCatalogTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db_url = DATABASE_URL
        cls.app = CatalogApplication(cls.db_url)
        with database(cls.db_url) as db:
            db.execute("TRUNCATE book_reports, catalog_snapshots, book_variants, observations, assets, books RESTART IDENTITY CASCADE")
            db.execute("INSERT INTO books(id,stable_key,title,language,source_page) VALUES('pg-book','pg-book','PostgreSQL smoke','en','https://www.dhammadownload.com/eBook-English.htm')")
            db.execute("INSERT INTO assets(id,stable_key,book_id,source_url,final_url,revision,digest,verified) VALUES('pg-asset','pg-asset','pg-book','https://www.dhammadownload.com/pg.pdf','https://www.dhammadownload.com/pg.pdf','pg-rev','digest',1)")

    @classmethod
    def tearDownClass(cls):
        with database(cls.db_url) as db:
            db.execute("TRUNCATE book_reports, catalog_snapshots, book_variants, observations, assets, books RESTART IDENTITY CASCADE")

    def call(self, path, method="GET", query="", body=None):
        payload = b"" if body is None else json.dumps(body).encode()
        environ = {"REQUEST_METHOD": method, "PATH_INFO": path, "QUERY_STRING": query,
            "CONTENT_LENGTH": str(len(payload)), "wsgi.input": io.BytesIO(payload), "wsgi.url_scheme": "http",
            "SERVER_NAME": "localhost", "SERVER_PORT": "8000"}
        state = {}

        def start_response(status, headers):
            state["status"] = int(status.split()[0])
            state["headers"] = dict(headers)

        response = b"".join(self.app(environ, start_response))
        state["body"] = json.loads(response) if response else None
        return state

    def test_migrations_catalog_snapshots_and_report_persist(self):
        page = self.call("/v1/books", query="limit=1")
        self.assertEqual(page["status"], 200)
        self.assertEqual(page["body"]["items"][0]["id"], "pg-book")
        report = self.call("/v1/book-reports", method="POST", body={
            "bookId": "pg-book", "assetId": "pg-asset", "revision": "pg-rev", "issue": "broken-file",
        })
        self.assertEqual(report["status"], 201)
        with database(self.db_url) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM book_reports").fetchone()[0], 1)


if __name__ == "__main__":
    unittest.main()
