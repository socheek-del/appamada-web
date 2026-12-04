from __future__ import annotations

import hashlib
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from catalog.db import database
from catalog.indexer import Crawler, _is_html_source_path, _is_pdf_candidate, canonical_url, verify_pdf
from catalog.scheduler import run_cycle


PDF = b"%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n"
LARGE_PDF = PDF + b"x" * (2 * 1024 * 1024)
RETRY_AVAILABLE = False
FIXTURES = Path(__file__).parent.parent / "fixtures" / "source"


class FixtureHandler(BaseHTTPRequestHandler):
    def log_message(self, *_args) -> None:
        pass

    def do_GET(self):
        global RETRY_AVAILABLE
        if self.headers.get("If-None-Match") == '"fixture-v1"' and self.path != "/robots.txt":
            self.send_response(304)
            self.send_header("ETag", '"fixture-v1"')
            self.end_headers()
            return
        if self.path == "/robots.txt":
            return self._send(200, b"User-agent: *\nAllow: /\n", "text/plain")
        page_path = urlsplit(self.path).path
        if page_path == "/retry.htm":
            return self._send(200, b'<html><a href="/files/retry.pdf">Retry book PDF</a></html>', "text/html")
        if page_path == "/filters.htm":
            body = b'''<html><a href="/files/extensionless">Dhamma PDF download</a>
                <a href="/archive/">Archive directory</a>
                <a href="/App/mobile.apk">Mobile app</a>
                <a href="/media/teaching.mp4">Teaching video</a>
                <a href="/images/cover.jpg">Book cover</a></html>'''
            return self._send(200, body, "text/html; charset=utf-8")
        fixture_path = {"/": "home.html", "/home": "home.html", "/eBook-English.htm": "ebook-english.html",
                        "/eBook-Myanmar.htm": "ebook-myanmar.html", "/teachers.htm": "teacher.html",
                        "/teacher.htm": "teacher.html", "/mixed.htm": "mixed-media.html"}.get(page_path)
        if fixture_path:
            return self._send(200, (FIXTURES / fixture_path).read_bytes(), "text/html; charset=utf-8")
        if page_path == "/empty.htm":
            return self._send(200, b"<html><title>Empty source</title></html>", "text/html; charset=utf-8")
        if page_path == "/archive/":
            return self._send(200, b"<html><title>Archive</title></html>", "text/html; charset=utf-8")
        if page_path == "/elearning/":
            return self._send(200, b"<html><title>eLearning</title></html>", "text/html; charset=utf-8")
        if page_path == "/redirect.pdf":
            self.send_response(302)
            self.send_header("Location", "/files/redirect-target.pdf")
            self.end_headers()
            return
        if page_path.startswith("/files/"):
            if page_path == "/files/retry.pdf" and not RETRY_AVAILABLE:
                return self._send(404, b"not found", "text/plain")
            if page_path == "/files/large.pdf":
                value = self.headers.get("Range", "")
                if value.startswith("bytes=0-"):
                    end = min(int(value.split("-", 1)[1]), len(LARGE_PDF) - 1)
                    self.send_response(206)
                    self.send_header("Content-Type", "application/pdf")
                    self.send_header("Content-Range", f"bytes 0-{end}/{len(LARGE_PDF)}")
                    self.send_header("Content-Length", str(end + 1))
                    self.send_header("ETag", '"fixture-v1"')
                    self.end_headers()
                    self.wfile.write(LARGE_PDF[:end + 1])
                    return
                return self._send(200, LARGE_PDF, "application/pdf")
            path = page_path
            if path == "/files/extensionless":
                mime = "application/octet-stream"
            else:
                mime = "application/pdf"
            return self._send(200, PDF, mime)
        return self._send(404, b"not found", "text/plain")

    def _send(self, status: int, body: bytes, mime: str):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("ETag", '"fixture-v1"')
        self.end_headers()
        self.wfile.write(body)


class IndexerIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), FixtureHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.origin = f"http://127.0.0.1:{cls.server.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def setUp(self):
        self.temp = TemporaryDirectory()
        self.db_path = Path(self.temp.name) / "catalog.sqlite3"

    def tearDown(self):
        self.temp.cleanup()

    def test_canonical_urls_percent_encode_unicode_paths_and_queries(self):
        url = canonical_url("https://www.example.com/မြန်မာ/စာအုပ်.pdf?q=တရား#page=2")
        self.assertTrue(url.isascii())
        self.assertEqual(url, "https://www.example.com/%E1%80%99%E1%80%BC%E1%80%94%E1%80%BA%E1%80%99%E1%80%AC/%E1%80%85%E1%80%AC%E1%80%A1%E1%80%AF%E1%80%95%E1%80%BA.pdf?q=%E1%80%90%E1%80%9B%E1%80%AC%E1%80%B8")

    def test_resume_normalizes_legacy_unicode_candidate_urls(self):
        crawler = Crawler(self.db_path, workers=1, delay=0)
        run_id = crawler.start([])
        source_page = self.origin + "/teacher.htm"
        legacy_url = self.origin + "/files/မြန်မာစာအုပ်.pdf"
        with database(self.db_path) as db:
            db.execute("INSERT INTO pdf_candidates(run_id,source_page,url,original_label,language,status,attempts,error) VALUES(?,?,?,?,?,'failed',1,'UnicodeEncodeError')",
                       (run_id, source_page, legacy_url, "Unicode PDF", "my"))
            db.execute("UPDATE crawl_runs SET status='partial' WHERE id=?", (run_id,))
        report = crawler.resume(run_id)
        self.assertEqual(report["status"], "complete")
        with database(self.db_path) as db:
            candidate = db.execute("SELECT url,status,asset_id FROM pdf_candidates WHERE run_id=?", (run_id,)).fetchone()
            self.assertTrue(candidate["url"].isascii())
            self.assertEqual(candidate["status"], "verified")
            self.assertTrue(candidate["asset_id"])

    def test_resumable_indexing_redirects_extensionless_and_repeated_ids(self):
        crawler = Crawler(self.db_path, workers=1, delay=0, max_pages=1)
        run_id = crawler.start([(self.origin + "/", "unknown")])
        report = crawler.resume(run_id)
        while report["status"] == "interrupted":
            report = crawler.resume(run_id)
        self.assertEqual(report["status"], "partial")  # One missing source PDF remains an explicit exception.
        with database(self.db_path) as db:
            self.assertGreaterEqual(db.execute("SELECT COUNT(*) FROM frontier WHERE run_id=? AND status='visited'", (run_id,)).fetchone()[0], 6)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM assets WHERE verified=1").fetchone()[0], 4)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM url_aliases").fetchone()[0], 5)
            self.assertTrue(db.execute("SELECT 1 FROM assets WHERE final_url LIKE '%redirect-target.pdf'").fetchone())
            self.assertTrue(db.execute("SELECT 1 FROM assets WHERE source_url LIKE '%extensionless'").fetchone())
            redirect_asset = db.execute("SELECT asset_id FROM url_aliases WHERE canonical_url LIKE '%/redirect.pdf'").fetchone()[0]
            direct_asset = db.execute("SELECT asset_id FROM url_aliases WHERE canonical_url LIKE '%/redirect-target.pdf'").fetchone()[0]
            self.assertEqual(redirect_asset, direct_asset)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM pdf_candidates WHERE run_id=? AND url LIKE '%missing.pdf' AND status='failed'", (run_id,)).fetchone()[0], 2)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM assets WHERE digest=?", (hashlib.sha256(PDF).hexdigest(),)).fetchone()[0], 4)
            first_asset_ids = {row[0] for row in db.execute("SELECT id FROM assets WHERE verified=1")}

        next_run = crawler.start([(self.origin + "/", "unknown")])
        # No truncation on the recheck. The known IDs and digests remain stable despite duplicate links.
        crawler.max_pages = None
        second = crawler.resume(next_run)
        self.assertEqual(second["status"], "partial")
        with database(self.db_path) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM assets").fetchone()[0], 4)
            self.assertEqual({row[0] for row in db.execute("SELECT id FROM assets WHERE verified=1")}, first_asset_ids)
            self.assertGreaterEqual(db.execute("SELECT duplicate_links FROM crawl_runs WHERE id=?", (next_run,)).fetchone()[0], 1)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM crawl_runs WHERE status='partial'").fetchone()[0], 2)

    def test_large_pdf_uses_bounded_range_probe_and_marks_prefix_digest(self):
        info = verify_pdf(self.origin + "/files/large.pdf", timeout=5, delay=0)
        self.assertIsNotNone(info)
        self.assertEqual(info["byte_length"], len(LARGE_PDF))
        self.assertFalse(info["digest_verified"])
        self.assertEqual(info["digest"], hashlib.sha256(LARGE_PDF[:64 * 1024]).hexdigest())
        full = verify_pdf(self.origin + "/files/large.pdf", timeout=5, delay=0, full_digest=True)
        self.assertTrue(full["digest_verified"])
        self.assertEqual(full["digest"], hashlib.sha256(LARGE_PDF).hexdigest())

    def test_withdrawal_reconciliation_is_scoped_to_seed_host(self):
        with database(self.db_path) as db:
            db.execute("INSERT INTO books(id,stable_key,title,language,source_page) VALUES('local','local','Local title','en',?)", (self.origin + "/empty.htm",))
            db.execute("INSERT INTO books(id,stable_key,title,language,source_page) VALUES('outside','outside','Outside title','en','https://another.example/old.htm')")
        crawler = Crawler(self.db_path, workers=1, delay=0)
        for _ in range(2):
            run_id = crawler.start([(self.origin + "/empty.htm", "en")])
            report = crawler.resume(run_id)
            self.assertEqual(report["status"], "complete")
        with database(self.db_path) as db:
            self.assertEqual(db.execute("SELECT status FROM books WHERE id='local'").fetchone()[0], "withdrawn")
            self.assertEqual(db.execute("SELECT status FROM books WHERE id='outside'").fetchone()[0], "published")

    def test_partial_run_can_retry_a_durable_pdf_candidate(self):
        global RETRY_AVAILABLE
        RETRY_AVAILABLE = False
        crawler = Crawler(self.db_path, workers=1, delay=0)
        run_id = crawler.start([(self.origin + "/retry.htm", "en")])
        first = crawler.resume(run_id)
        self.assertEqual(first["status"], "partial")
        self.assertEqual(first["unresolved_urls"], 1)
        RETRY_AVAILABLE = True
        second = crawler.resume(run_id)
        self.assertEqual(second["status"], "complete")
        with database(self.db_path) as db:
            self.assertEqual(db.execute("SELECT status FROM pdf_candidates WHERE run_id=?", (run_id,)).fetchone()[0], "verified")
            self.assertEqual(db.execute("SELECT COUNT(*) FROM assets WHERE verified=1").fetchone()[0], 1)

    def test_crawl_page_limit_caps_parallel_batches_and_binary_links_are_skipped(self):
        crawler = Crawler(self.db_path, workers=4, delay=0, max_pages=2)
        run_id = crawler.start([(self.origin + "/", "unknown")])
        report = crawler.resume(run_id)
        self.assertEqual(report["status"], "interrupted")
        with database(self.db_path) as db:
            visited = db.execute("SELECT COUNT(*) FROM frontier WHERE run_id=? AND status='visited'", (run_id,)).fetchone()[0]
            self.assertEqual(visited, 2)
            self.assertEqual(db.execute("SELECT pages_completed FROM crawl_runs WHERE id=?", (run_id,)).fetchone()[0], 2)

        filtered_run = Crawler(self.db_path, workers=2, delay=0).start([(self.origin + "/filters.htm", "en")])
        filtered = Crawler(self.db_path, workers=2, delay=0).resume(filtered_run)
        self.assertEqual(filtered["status"], "complete")
        with database(self.db_path) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM pdf_candidates WHERE run_id=? AND status='verified'", (filtered_run,)).fetchone()[0], 1)
            frontier_urls = {row[0] for row in db.execute("SELECT url FROM frontier WHERE run_id=?", (filtered_run,))}
            self.assertFalse(any(url.endswith(('.apk', '.mp4', '.jpg')) for url in frontier_urls))

    def test_document_and_source_page_classification_is_conservative(self):
        self.assertTrue(_is_pdf_candidate("https://example.test/files/report.PDF", "Annual report"))
        self.assertTrue(_is_pdf_candidate("https://example.test/file", "PDF download"))
        self.assertFalse(_is_pdf_candidate("https://example.test/elearning/", "Dhammadownload"))
        self.assertFalse(_is_pdf_candidate("https://youtube.com/subscription_center", "Subscribe to Dhammadownloadlive"))
        self.assertTrue(_is_html_source_path("/eBook-English.htm"))
        self.assertTrue(_is_html_source_path("/category/"))
        self.assertFalse(_is_html_source_path("/App/dhammadownload.apk"))
        self.assertFalse(_is_html_source_path("/library/lecture.mp4"))

    def test_resume_reclassifies_false_positive_candidates(self):
        crawler = Crawler(self.db_path, workers=1, delay=0)
        run_id = crawler.start([(self.origin + "/empty.htm", "en")])
        with database(self.db_path) as db:
            for url, label in ((self.origin + "/elearning/", "Dhammadownload"),
                               ("https://youtube.com/subscription_center", "Subscribe to Dhammadownloadlive")):
                db.execute("INSERT INTO pdf_candidates(run_id,source_page,url,original_label,language,status,error) VALUES(?,?,?,?,?,'failed','not a PDF')",
                           (run_id, self.origin + "/empty.htm", url, label, "en"))
            db.execute("UPDATE crawl_runs SET pdf_candidates=2 WHERE id=?", (run_id,))
        report = crawler.resume(run_id)
        self.assertEqual(report["status"], "complete")
        self.assertEqual(report["pdf_candidates"], 0)
        with database(self.db_path) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM pdf_candidates WHERE run_id=?", (run_id,)).fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT status FROM frontier WHERE run_id=? AND url=?", (run_id, self.origin + "/elearning/")).fetchone()[0], "visited")
            self.assertFalse(db.execute("SELECT 1 FROM frontier WHERE run_id=? AND url LIKE '%youtube.com%'", (run_id,)).fetchone())

    def test_scheduled_cycle_runs_the_regular_crawler_entry_point(self):
        report = run_cycle(Crawler(self.db_path, workers=1, delay=0), [(self.origin + "/empty.htm", "en")])
        self.assertEqual(report["status"], "complete")
        self.assertEqual(report["pages_completed"], 1)


if __name__ == "__main__":
    unittest.main()
