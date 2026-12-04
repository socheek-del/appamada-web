from __future__ import annotations

import hashlib
import io
import json
import unittest
from email.message import Message
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from catalog.api import CatalogApplication, _range
from catalog.db import database


PDF = b"%PDF-1.4\nfixture-pdf-content\n%%EOF\n"


class FakeResponse(io.BytesIO):
    def __init__(self, body: bytes, status: int, headers: dict[str, str], url: str):
        super().__init__(body)
        self.status = status
        self.headers = Message()
        for key, value in headers.items():
            self.headers[key] = value
        self._url = url

    def geturl(self):
        return self._url


class FakeOpener:
    def __init__(self, response: FakeResponse):
        self.response = response

    def open(self, _request, timeout=30):
        return self.response


class CatalogAPITests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.db_path = Path(self.temp.name) / "catalog.sqlite3"
        self.app = CatalogApplication(self.db_path, allowed_asset_hosts=["dhammadownload.com"])
        with database(self.db_path) as db:
            db.execute("INSERT INTO books(id,stable_key,title,author,language,source_page) VALUES('book-a','key-a','A Meditation Guide','M. Teacher','en','https://dhammadownload.com/teacher.htm')")
            db.execute("INSERT INTO books(id,stable_key,title,author,language,source_page) VALUES('book-b','key-b','မြန်မာ တရားစာအုပ်',NULL,'my','https://dhammadownload.com/eBook-Myanmar.htm')")
            db.execute("INSERT INTO books(id,stable_key,title,author,language,status,source_page) VALUES('book-gone','key-gone','Withdrawn title',NULL,'en','withdrawn','https://dhammadownload.com/old.htm')")
            db.execute("INSERT INTO assets(id,stable_key,book_id,label,part_order,source_url,final_url,byte_length,revision,digest,verified,etag) VALUES('asset-a','asset-key-a','book-a','Part 1',1,'https://dhammadownload.com/a.pdf','https://dhammadownload.com/a.pdf',?, 'rev-a', ?, 1, ?)", (len(PDF), hashlib.sha256(PDF).hexdigest(), '"source-v1"'))
            db.execute("INSERT INTO observations(source_page,original_label,asset_id,first_seen_run,last_seen_run) VALUES('https://dhammadownload.com/teacher.htm','Meditation Guide Part 1','asset-a','run','run')")
            db.execute("INSERT INTO book_variants(book_id,variant) VALUES('book-b','Old Spelling')")

    def tearDown(self):
        self.temp.cleanup()

    def call(self, path="/", method="GET", query="", body=None, headers=None):
        payload = b"" if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        environ = {"REQUEST_METHOD": method, "PATH_INFO": path, "QUERY_STRING": query,
            "CONTENT_LENGTH": str(len(payload)), "wsgi.input": io.BytesIO(payload), "wsgi.url_scheme": "http",
            "SERVER_NAME": "localhost", "SERVER_PORT": "8000", "HTTP_ORIGIN": "https://appamada.example"}
        for key, value in (headers or {}).items():
            environ["HTTP_" + key.upper().replace("-", "_")] = value
        state = {}
        def start_response(status, response_headers):
            state["status"] = int(status.split()[0])
            state["headers"] = dict(response_headers)
        response = b"".join(self.app(environ, start_response))
        state["body"] = json.loads(response) if state["headers"].get("Content-Type", "").startswith("application/json") and response else response
        return state

    def test_catalog_snapshots_search_and_book_states(self):
        first = self.call("/v1/books", query="limit=1")
        self.assertEqual(first["status"], 200)
        self.assertEqual(first["body"]["items"][0]["id"], "book-a")
        token = first["body"]["nextCursor"]
        self.assertTrue(token)
        with database(self.db_path) as db:
            db.execute("UPDATE books SET title='Changed after snapshot' WHERE id='book-b'")
            db.execute("INSERT INTO books(id,stable_key,title,language,source_page) VALUES('book-new','key-new','New title','en','source')")
        second = self.call("/v1/books", query="limit=1&cursor=" + token)
        self.assertEqual(second["status"], 200)
        self.assertEqual(second["body"]["items"][0]["title"], "မြန်မာ တရားစာအုပ်")
        mismatch = self.call("/v1/books", query="limit=1&q=other&cursor=" + token)
        self.assertEqual(mismatch["status"], 400)
        search = self.call("/v1/books", query="q=old%20spelling")
        self.assertEqual([item["id"] for item in search["body"]["items"]], ["book-b"])
        invalid = self.call("/v1/books", query="cursor=bad")
        self.assertEqual(invalid["status"], 400)
        self.assertEqual(self.call("/v1/books/missing")["status"], 404)
        self.assertEqual(self.call("/v1/books/book-gone")["status"], 410)

    def test_problem_reports_require_and_preserve_revision(self):
        report = {"bookId": "book-a", "assetId": "asset-a", "revision": "rev-a", "issue": "missing-pages", "message": "Pages 20-21 are absent"}
        received = self.call("/v1/book-reports", method="POST", body=report)
        self.assertEqual(received["status"], 201)
        self.assertTrue(received["body"]["received"])
        with database(self.db_path) as db:
            row = db.execute("SELECT book_id,asset_id,revision,issue,message FROM book_reports").fetchone()
            self.assertEqual(tuple(row), ("book-a", "asset-a", "rev-a", "missing-pages", "Pages 20-21 are absent"))
        stale = report | {"revision": "rev-old"}
        self.assertEqual(self.call("/v1/book-reports", method="POST", body=stale)["status"], 409)

    def test_byte_range_validation(self):
        self.assertEqual(_range("bytes=2-8", 20), (2, 8))
        self.assertEqual(_range("bytes=-4", 20), (16, 19))
        self.assertEqual(_range("bytes=5-", 20), (5, 19))
        for invalid in ("bytes=20-", "bytes=8-2", "bytes=0-1,4-5", "items=0-1"):
            with self.assertRaises(ValueError):
                _range(invalid, 20)

    def test_revision_pdf_ranges_and_changed_source(self):
        url = "https://dhammadownload.com/a.pdf"
        first = FakeResponse(PDF[:5], 206, {"ETag": '"source-v1"', "Content-Range": f"bytes 0-4/{len(PDF)}", "Content-Length": "5"}, url)
        with patch("catalog.api.urllib.request.build_opener", return_value=FakeOpener(first)):
            response = self.call("/v1/assets/asset-a/revisions/rev-a/pdf", headers={"Range": "bytes=0-4"})
        self.assertEqual(response["status"], 206)
        self.assertEqual(response["body"], PDF[:5])
        self.assertEqual(response["headers"]["Content-Range"], f"bytes 0-4/{len(PDF)}")
        changed = FakeResponse(PDF, 200, {"ETag": '"source-v2"', "Content-Length": str(len(PDF))}, url)
        with patch("catalog.api.urllib.request.build_opener", return_value=FakeOpener(changed)):
            stale = self.call("/v1/assets/asset-a/revisions/rev-a/pdf")
        self.assertEqual(stale["status"], 410)


if __name__ == "__main__":
    unittest.main()
