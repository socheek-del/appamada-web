from __future__ import annotations

import argparse
import hashlib
import html
import json
import logging
import mimetypes
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.robotparser
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Iterable

from .db import connect, database, new_run, stable_id


DEFAULT_SEEDS = [
    ("https://www.dhammadownload.com/", "unknown"),
    ("https://www.dhammadownload.com/eBook-English.htm", "en"),
    ("https://www.dhammadownload.com/eBook-Myanmar.htm", "my"),
]
USER_AGENT = "AppamadaCatalogBot/1.0 (+https://github.com/socheek-del/appamada-web; catalog indexing)"
PDF_PREFIX = b"%PDF-"
PDF_PROBE_BYTES = 64 * 1024
SOURCE_PARSER_VERSION = 2
HTML_SUFFIXES = {".htm", ".html", ".php", ".asp", ".aspx", ".xml"}
PART_RE = re.compile(r"(?:\b(?:part|volume|vol\.?|book)\s*([0-9]+)|(?:အတွဲ|အပိုင်း)\s*([၀-၉0-9]+))", re.I)
SPACE_RE = re.compile(r"\s+")
ANCHOR_TAG_RE = re.compile(r"<a\b[^>]*>", re.I | re.S)
HREF_RE = re.compile(r"(?:^|\s)href\s*=\s*(?:\"([^\"]*)\"|'([^']*)'|([^\s>]+))", re.I)
ANCHOR_END_RE = re.compile(r"</a\s*>", re.I)
_robots: dict[str, urllib.robotparser.RobotFileParser] = {}
_robots_lock = threading.Lock()
_host_locks: dict[str, threading.Lock] = {}
_host_last_request: dict[str, float] = {}
_host_guard = threading.Lock()


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def sqlite3_datetime(value: str | datetime) -> float:
    if isinstance(value, datetime):
        parsed = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    else:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.timestamp()


def canonical_url(url: str) -> str:
    parsed = urllib.parse.urlsplit(url.strip())
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.hostname:
        raise ValueError(f"unsupported URL: {url}")
    host = parsed.hostname.encode("idna").decode("ascii").lower()
    port = parsed.port
    netloc = host if port in (None, 80 if parsed.scheme.lower() == "http" else 443) else f"{host}:{port}"
    path = parsed.path or "/"
    # Source links can contain Burmese titles directly in their URL. urllib's
    # HTTP request builder requires non-ASCII path and query characters to be
    # percent-encoded before it writes the request line.
    path = urllib.parse.quote(path, safe="/%:@!$&'()*+,;=-._~%")
    query = urllib.parse.quote(parsed.query, safe="=&?/:@!$'()*+,;-%._~")
    # Normalize percent-escape casing without unescaping reserved delimiters.
    path = re.sub(r"%[0-9a-fA-F]{2}", lambda m: m.group(0).upper(), path)
    query = re.sub(r"%[0-9a-fA-F]{2}", lambda m: m.group(0).upper(), query)
    return urllib.parse.urlunsplit((parsed.scheme.lower(), netloc, path, query, ""))


def source_language(url: str, inherited: str = "unknown") -> str:
    haystack = urllib.parse.unquote(url).lower()
    if any(token in haystack for token in ("ebook-myanmar", "ebook-my", "-myanmar", "/my/")):
        return "my"
    if any(token in haystack for token in ("ebook-english", "ebook-en", "-english", "/en/")):
        return "en"
    return inherited


def _clean_label(label: str) -> str:
    return SPACE_RE.sub(" ", html.unescape(label)).strip(" \t\r\n\u00a0")


def page_title(data: bytes, fallback: str) -> tuple[str, list[tuple[str, str]]]:
    source = data.decode("utf-8", errors="replace")
    title_match = re.search(r"<title\b[^>]*>(.*?)</title\s*>", source, re.I | re.S)
    title = _clean_label(re.sub(r"<[^>]+>", " ", title_match.group(1))) if title_match else ""
    # Legacy source pages contain broken conditional comments that stop the
    # stdlib HTMLParser before it reaches their anchors. Extract anchor tags
    # directly after removing comments and executable/style text.
    source = re.sub(r"<!--.*?-->", " ", source, flags=re.S)
    source = re.sub(r"<(script|style)\b[^>]*>.*?</\1\s*>", " ", source, flags=re.I | re.S)
    links: list[tuple[str, str]] = []
    for tag in ANCHOR_TAG_RE.finditer(source):
        attribute = HREF_RE.search(tag.group(0))
        if not attribute:
            continue
        href = next((value for value in attribute.groups() if value is not None), "")
        end = ANCHOR_END_RE.search(source, tag.end())
        next_anchor = ANCHOR_TAG_RE.search(source, tag.end())
        inner_end = end.start() if end and (not next_anchor or end.start() < next_anchor.start()) else next_anchor.start() if next_anchor else len(source)
        label_html = source[tag.end():inner_end]
        label = _clean_label(re.sub(r"<[^>]*>", " ", label_html))
        links.append((html.unescape(href.strip()), label))
    return title or fallback, links


def title_and_part(label: str, url: str) -> tuple[str, str | None, int]:
    text = _clean_label(label)
    filename = urllib.parse.unquote(urllib.parse.urlsplit(url).path.rsplit("/", 1)[-1])
    if not text or text.lower() in {"download", "pdf", "view", "click here", "here"}:
        text = filename
    if re.search(r"\.(?:pdf|php|aspx?)$", text, re.I):
        text = re.sub(r"\.(?:pdf|php|aspx?)$", "", text, flags=re.I)
    match = PART_RE.search(text)
    part_label = None
    part_number = 0
    if match:
        number_text = match.group(1) or match.group(2)
        translation = str.maketrans("၀၁၂၃၄၅၆၇၈၉", "0123456789")
        part_number = int(number_text.translate(translation))
        part_label = match.group(0).strip()
        text = text[:match.start()] + text[match.end():]
    title = _clean_label(re.sub(r"[_+]+", " ", text)).strip(" -–—_()[]")
    return title or "Untitled book", part_label, part_number


def _host(url: str) -> str:
    return urllib.parse.urlsplit(url).hostname or ""


def _same_site(first: str, second: str) -> bool:
    a, b = _host(first).lower(), _host(second).lower()
    if a == b:
        return True
    return a.endswith(".dhammadownload.com") and (b == "dhammadownload.com" or b.endswith(".dhammadownload.com")) or b.endswith(".dhammadownload.com") and a == "dhammadownload.com"


def _is_html_source_path(path: str) -> bool:
    """Allow navigable source pages while excluding linked media and downloads."""
    suffix = Path(urllib.parse.unquote(path)).suffix.casefold()
    return not suffix or suffix in HTML_SUFFIXES


def _is_pdf_candidate(url: str, label: str) -> bool:
    path = urllib.parse.urlsplit(url).path.casefold()
    suffix = Path(urllib.parse.unquote(path)).suffix.casefold()
    explicit_pdf = re.search(r"\.pdf(?:$|/)|%2e(?:pdf)(?:$|/)", path, re.I)
    explicit_label = bool(re.search(r"\b(?:pdf|download)\b", label, re.I))
    return bool(explicit_pdf or (not suffix and explicit_label))


def _wait_for_host(url: str, delay: float) -> None:
    host = _host(url)
    with _host_guard:
        lock = _host_locks.setdefault(host, threading.Lock())
    with lock:
        elapsed = time.monotonic() - _host_last_request.get(host, 0)
        if elapsed < delay:
            time.sleep(delay - elapsed)
        _host_last_request[host] = time.monotonic()


def _robot_parser(url: str, timeout: float) -> urllib.robotparser.RobotFileParser:
    parsed = urllib.parse.urlsplit(url)
    origin = f"{parsed.scheme}://{parsed.netloc}"
    with _robots_lock:
        if origin in _robots:
            return _robots[origin]
        parser = urllib.robotparser.RobotFileParser()
        parser.set_url(urllib.parse.urljoin(origin, "/robots.txt"))
        try:
            request = urllib.request.Request(parser.url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=timeout) as response:
                parser.parse(response.read(256 * 1024).decode("utf-8", errors="replace").splitlines())
        except (urllib.error.URLError, TimeoutError, OSError):
            # An unreachable robots file is treated as unavailable, not as a blanket disallow.
            parser.parse(["User-agent: *", "Allow: /"])
        _robots[origin] = parser
        return parser


def _fetch(url: str, timeout: float, max_bytes: int, conditional: tuple[str | None, str | None] = (None, None)) -> tuple[int, bytes, object, str]:
    headers = {"User-Agent": USER_AGENT, "Accept": "text/html,application/pdf,application/octet-stream;q=0.8,*/*;q=0.5"}
    if conditional[0]:
        headers["If-None-Match"] = conditional[0]
    if conditional[1]:
        headers["If-Modified-Since"] = conditional[1]
    request = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = response.read(max_bytes + 1)
            if len(body) > max_bytes:
                raise ValueError(f"response exceeds {max_bytes} byte safety limit")
            return response.status, body, response.headers, response.geturl()
    except urllib.error.HTTPError as response:
        if response.code == 304:
            return 304, b"", response.headers, response.geturl()
        raise


def verify_pdf(url: str, timeout: float, delay: float, retries: int = 3,
               conditional: tuple[str | None, str | None] | None = None, cached_asset=None,
               full_digest: bool = False) -> dict | None:
    for attempt in range(retries):
        try:
            robots = _robot_parser(url, timeout)
            if not robots.can_fetch(USER_AGENT, url):
                return None
            _wait_for_host(url, max(delay, robots.crawl_delay(USER_AGENT) or 0))
            request_headers = {"User-Agent": USER_AGENT}
            # Most source PDFs are large scans. A bounded range probe verifies
            # their signature and size without downloading the whole catalog.
            if not full_digest:
                request_headers["Range"] = f"bytes=0-{PDF_PROBE_BYTES - 1}"
            if conditional:
                if conditional[0]:
                    request_headers["If-None-Match"] = conditional[0]
                if conditional[1]:
                    request_headers["If-Modified-Since"] = conditional[1]
            request = urllib.request.Request(url, headers=request_headers)
            with urllib.request.urlopen(request, timeout=timeout) as response:
                status = getattr(response, "status", 200)
                probe = response.read(PDF_PROBE_BYTES + 1)
                content_range = response.headers.get("Content-Range", "")
                range_match = re.fullmatch(r"bytes 0-(\d+)/(\d+)", content_range.strip(), re.I)
                if status == 206 and not range_match:
                    return None
                length_header = response.headers.get("Content-Length")
                if status == 206:
                    total_length = int(range_match.group(2))
                else:
                    total_length = int(length_header) if length_header and length_header.isdigit() else None
                mime = response.headers.get_content_type().lower()
                final_url = canonical_url(response.geturl())
                if not probe.startswith(PDF_PREFIX):
                    return None
                etag = response.headers.get("ETag")
                last_modified = response.headers.get("Last-Modified")
                complete_probe = status == 206 and total_length == len(probe) or status != 206 and len(probe) <= PDF_PROBE_BYTES
                if complete_probe:
                    return {"final_url": final_url, "byte_length": len(probe), "etag": etag,
                            "last_modified": last_modified, "prefix": probe[:5],
                            "digest": hashlib.sha256(probe).hexdigest(), "digest_verified": True, "mime": mime}
                if full_digest and status != 206:
                    digest = hashlib.sha256(probe)
                    actual_length = len(probe)
                    while True:
                        chunk = response.read(1024 * 1024)
                        if not chunk:
                            break
                        digest.update(chunk)
                        actual_length += len(chunk)
                    return {"final_url": final_url, "byte_length": actual_length, "etag": etag,
                            "last_modified": last_modified, "prefix": probe[:5], "digest": digest.hexdigest(),
                            "digest_verified": True, "mime": mime}
                if not full_digest and (etag or last_modified):
                    return {"final_url": final_url, "byte_length": total_length, "etag": etag,
                            "last_modified": last_modified, "prefix": probe[:5],
                            "digest": hashlib.sha256(probe[:PDF_PROBE_BYTES]).hexdigest(),
                            "digest_verified": False, "mime": mime}
                # Without an origin validator, a full digest is required before
                # the API may serve this immutable revision.
                response.close()
                full_headers = {"User-Agent": USER_AGENT}
                if conditional and conditional[0]:
                    full_headers["If-None-Match"] = conditional[0]
                if conditional and conditional[1]:
                    full_headers["If-Modified-Since"] = conditional[1]
                with urllib.request.urlopen(urllib.request.Request(url, headers=full_headers), timeout=timeout) as full_response:
                    digest = hashlib.sha256()
                    prefix = b""
                    actual_length = 0
                    while True:
                        chunk = full_response.read(1024 * 1024)
                        if not chunk:
                            break
                        if len(prefix) < len(PDF_PREFIX):
                            prefix += chunk[:len(PDF_PREFIX) - len(prefix)]
                        digest.update(chunk)
                        actual_length += len(chunk)
                    if not prefix.startswith(PDF_PREFIX):
                        return None
                    return {"final_url": canonical_url(full_response.geturl()), "byte_length": actual_length,
                            "etag": full_response.headers.get("ETag") or etag,
                            "last_modified": full_response.headers.get("Last-Modified") or last_modified,
                            "prefix": prefix, "digest": digest.hexdigest(), "digest_verified": True,
                            "mime": full_response.headers.get_content_type().lower()}
        except urllib.error.HTTPError as error:
            if error.code == 304 and cached_asset:
                return {"final_url": cached_asset["final_url"], "byte_length": cached_asset["byte_length"],
                        "etag": cached_asset["etag"], "last_modified": cached_asset["last_modified"],
                        "digest": cached_asset["digest"], "digest_verified": bool(cached_asset["digest_verified"]),
                        "prefix": b"%PDF-", "mime": "application/pdf"}
            if error.code < 500 and error.code not in (408, 429):
                return None
            if attempt + 1 < retries:
                time.sleep(min(2 ** attempt, 8))
        except (urllib.error.URLError, TimeoutError, OSError):
            if attempt + 1 < retries:
                time.sleep(min(2 ** attempt, 8))
    return None


class Crawler:
    def __init__(self, db_path: str | Path, workers: int = 4, timeout: float = 20, delay: float = 0.4,
                 max_pages: int | None = None, allow_hosts: Iterable[str] = (), full_digests: bool = False) -> None:
        self.db_path = str(db_path)
        self.workers = max(1, min(workers, 8))
        self.timeout = timeout
        self.delay = delay
        self.max_pages = max_pages
        self.allow_hosts = {host.strip().lower().rstrip(".") for host in allow_hosts}
        self.full_digests = full_digests
        self._asset_lock = threading.Lock()

    def start(self, seeds: list[tuple[str, str]]) -> str:
        with database(self.db_path) as db:
            return new_run(db, [(canonical_url(url), language) for url, language in seeds])

    def resume(self, run_id: str) -> dict:
        with database(self.db_path) as db:
            run = db.execute("SELECT * FROM crawl_runs WHERE id=?", (run_id,)).fetchone()
            if not run:
                raise ValueError(f"unknown crawl run: {run_id}")
            if run["status"] == "complete":
                return self.report(db, run_id)
            if run["status"] == "partial":
                # An explicit --resume is a deliberate retry of prior exceptions.
                db.execute("UPDATE frontier SET status='pending',attempts=0,error=NULL,next_attempt_at=NULL WHERE run_id=? AND status='failed'", (run_id,))
                db.execute("UPDATE pdf_candidates SET status='pending',attempts=0,error=NULL WHERE run_id=? AND status='failed'", (run_id,))
                db.execute("UPDATE crawl_runs SET status='running',unresolved_urls=0,failed_urls=0,finished_at=NULL WHERE id=?", (run_id,))
            db.execute("UPDATE frontier SET status='pending' WHERE run_id=? AND status='in_progress'", (run_id,))
            db.execute("UPDATE pdf_candidates SET status='pending' WHERE run_id=? AND status='in_progress'", (run_id,))
            self._canonicalize_pending_candidates(db, run_id)
            self._reclassify_non_pdf_candidates(db, run_id)
            seeds = json.loads(run["seeds_json"])
        processed_pages = 0
        duplicates = 0
        while True:
            if self.max_pages is not None and processed_pages >= self.max_pages:
                break
            with database(self.db_path) as db:
                batch_limit = self.workers if self.max_pages is None else min(self.workers, self.max_pages - processed_pages)
                rows = db.execute("SELECT url,language,attempts FROM frontier WHERE run_id=? AND status='pending' AND (next_attempt_at IS NULL OR next_attempt_at<=CURRENT_TIMESTAMP) ORDER BY url LIMIT ?", (run_id, batch_limit)).fetchall()
                if not rows:
                    pending = db.execute("SELECT MIN(next_attempt_at) FROM frontier WHERE run_id=? AND status='pending'", (run_id,)).fetchone()[0]
                    if pending:
                        delay = max(0.1, min(5, (sqlite3_datetime(pending) - time.time())))
                    else:
                        break
                else:
                    delay = 0
                if delay:
                    time.sleep(delay)
                    continue
                for row in rows:
                    db.execute("UPDATE frontier SET status='in_progress', attempts=attempts+1 WHERE run_id=? AND url=?", (run_id, row["url"]))
            with ThreadPoolExecutor(max_workers=self.workers) as pool:
                futures = {pool.submit(self._fetch_page, row["url"], row["language"]): row for row in rows}
                for future in as_completed(futures):
                    processed_pages += 1
                    if processed_pages % 100 == 0:
                        logging.info("crawl %s attempted %s source pages in this pass", run_id, processed_pages)
                    row = futures[future]
                    url = row["url"]
                    try:
                        result = future.result()
                    except Exception as error:
                        result = {"error": f"{type(error).__name__}: {error}"}
                    if result.get("blocked"):
                        with database(self.db_path) as db:
                            db.execute("UPDATE frontier SET status='blocked',error=? WHERE run_id=? AND url=?", (result["blocked"], run_id, url))
                        continue
                    if result.get("error"):
                        attempt = row["attempts"] + 1
                        status = "pending" if attempt < 3 else "failed"
                        with database(self.db_path) as db:
                            retry_seconds = min(2 ** max(attempt - 1, 0), 8)
                            retry_at = datetime.now(timezone.utc) + timedelta(seconds=retry_seconds) if status == "pending" else None
                            if retry_at and not getattr(db, "is_postgres", False):
                                retry_at = retry_at.strftime("%Y-%m-%d %H:%M:%S")
                            db.execute("UPDATE frontier SET status=?,error=?,next_attempt_at=? WHERE run_id=? AND url=?", (status, result["error"][:500], retry_at, run_id, url))
                        continue
                    current_lang = source_language(result["final_url"], row["language"])
                    with database(self.db_path) as db:
                        db.execute("UPDATE frontier SET status='visited',error=NULL WHERE run_id=? AND url=?", (run_id, url))
                        db.execute("UPDATE crawl_runs SET pages_completed=pages_completed+1 WHERE id=?", (run_id,))
                        db.execute("INSERT INTO source_pages(url,final_url,page_title,language,etag,last_modified,content_hash,links_json,parser_version) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(url) DO UPDATE SET final_url=excluded.final_url,page_title=excluded.page_title,language=excluded.language,etag=excluded.etag,last_modified=excluded.last_modified,content_hash=excluded.content_hash,links_json=excluded.links_json,parser_version=excluded.parser_version,last_seen_at=CURRENT_TIMESTAMP",
                            (url, result["final_url"], result["title"], current_lang, result.get("etag"), result.get("last_modified"), result["content_hash"], json.dumps(result["links"], ensure_ascii=False), SOURCE_PARSER_VERSION))
                        db.commit()
                    candidates: dict[str, tuple[str, str]] = {}
                    pages_to_add: dict[str, str] = {}
                    for href, label in result["links"]:
                        href = href.strip()
                        if not href or href.startswith(("#", "javascript:", "mailto:", "tel:", "data:")):
                            continue
                        absolute = urllib.parse.urljoin(result["final_url"], href)
                        try:
                            absolute = canonical_url(absolute)
                        except ValueError:
                            continue
                        linked_lang = source_language(absolute, current_lang)
                        if _is_pdf_candidate(absolute, label):
                            if absolute in candidates:
                                duplicates += 1
                            else:
                                candidates[absolute] = (label, linked_lang)
                        elif _same_site(absolute, result["final_url"]) and _is_html_source_path(urllib.parse.urlsplit(absolute).path):
                            pages_to_add[absolute] = linked_lang
                    with database(self.db_path) as db:
                        for page_url, language in pages_to_add.items():
                            db.execute("INSERT OR IGNORE INTO frontier(run_id,url,language) VALUES(?,?,?)", (run_id, page_url, language))
                        for asset_url, (label, language) in candidates.items():
                            inserted = db.execute("INSERT OR IGNORE INTO pdf_candidates(run_id,source_page,url,original_label,language) VALUES(?,?,?,?,?)",
                                (run_id, result["final_url"], asset_url, label, language)).rowcount
                            if inserted:
                                db.execute("UPDATE crawl_runs SET pdf_candidates=pdf_candidates+1 WHERE id=?", (run_id,))
                            final_host = _host(asset_url)
                            if final_host and final_host != _host(result["final_url"]):
                                db.execute("INSERT INTO external_hosts(hostname) VALUES(?) ON CONFLICT(hostname) DO UPDATE SET last_seen_at=CURRENT_TIMESTAMP,candidate_count=candidate_count+1", (final_host,))
                        db.commit()
        self._process_candidates(run_id)
        with database(self.db_path) as db:
            outstanding = db.execute("SELECT COUNT(*) FROM frontier WHERE run_id=? AND status IN ('pending','in_progress')", (run_id,)).fetchone()[0]
            failed_pages = db.execute("SELECT COUNT(*) FROM frontier WHERE run_id=? AND status IN ('failed','blocked')", (run_id,)).fetchone()[0]
            unresolved = db.execute("SELECT COUNT(DISTINCT url) FROM pdf_candidates WHERE run_id=? AND status IN ('failed','blocked')", (run_id,)).fetchone()[0]
            complete = outstanding == 0 and failed_pages == 0 and unresolved == 0
            status = "interrupted" if outstanding and self.max_pages is not None and processed_pages >= self.max_pages else "complete" if complete else "partial"
            db.execute("UPDATE crawl_runs SET status=?,finished_at=?,failed_urls=?,unresolved_urls=?,duplicate_links=duplicate_links+? WHERE id=?", (status, now_iso(), failed_pages, unresolved, duplicates, run_id))
            if complete:
                seen_books = {row[0] for row in db.execute("SELECT DISTINCT a.book_id FROM observations o JOIN assets a ON a.id=o.asset_id WHERE o.last_seen_run=?", (run_id,))}
                seeds = json.loads(db.execute("SELECT seeds_json FROM crawl_runs WHERE id=?", (run_id,)).fetchone()[0])
                seed_urls = [seed[0] for seed in seeds]
                for book in db.execute("SELECT id FROM books WHERE status='published'").fetchall():
                    book_row = db.execute("SELECT source_page FROM books WHERE id=?", (book["id"],)).fetchone()
                    if not any(_same_site(book_row["source_page"], seed_url) for seed_url in seed_urls):
                        continue
                    if book["id"] in seen_books:
                        db.execute("UPDATE books SET missing_complete_runs=0 WHERE id=?", (book["id"],))
                    else:
                        db.execute("UPDATE books SET missing_complete_runs=missing_complete_runs+1 WHERE id=?", (book["id"],))
                        db.execute("UPDATE books SET status='withdrawn' WHERE id=? AND missing_complete_runs>=2", (book["id"],))
            self._write_coverage(db, run_id, status)
            return self.report(db, run_id)

    def _process_candidates(self, run_id: str) -> None:
        processed = 0
        while True:
            with database(self.db_path) as db:
                rows = db.execute("SELECT * FROM pdf_candidates WHERE run_id=? AND status='pending' ORDER BY url,source_page LIMIT ?", (run_id, self.workers)).fetchall()
                if not rows:
                    return
                for row in rows:
                    db.execute("UPDATE pdf_candidates SET status='in_progress',attempts=attempts+1 WHERE run_id=? AND source_page=? AND url=? AND original_label=?",
                               (run_id, row["source_page"], row["url"], row["original_label"]))
            with ThreadPoolExecutor(max_workers=self.workers) as pool:
                futures = {pool.submit(self._verify_candidate, run_id, row): row for row in rows}
                for future in as_completed(futures):
                    row = futures[future]
                    try:
                        result = future.result()
                    except Exception as error:
                        result = {"error": f"{type(error).__name__}: {error}"}
                    with database(self.db_path) as db:
                        db.execute("UPDATE pdf_candidates SET status=?,asset_id=?,error=? WHERE run_id=? AND source_page=? AND url=? AND original_label=?",
                                   ("verified" if result.get("asset_id") else "failed", result.get("asset_id"), result.get("error"),
                                    run_id, row["source_page"], row["url"], row["original_label"]))
                    processed += 1
                    if processed % 250 == 0:
                        logging.info("crawl %s verified %s PDF candidate checks", run_id, processed)

    @staticmethod
    def _canonicalize_pending_candidates(db, run_id: str) -> None:
        rows = db.execute("SELECT source_page,url,original_label FROM pdf_candidates WHERE run_id=? AND status='pending'", (run_id,)).fetchall()
        for row in rows:
            normalized = canonical_url(row["url"])
            if normalized == row["url"]:
                continue
            duplicate = db.execute("SELECT 1 FROM pdf_candidates WHERE run_id=? AND source_page=? AND url=? AND original_label=?",
                                   (run_id, row["source_page"], normalized, row["original_label"])).fetchone()
            if duplicate:
                db.execute("DELETE FROM pdf_candidates WHERE run_id=? AND source_page=? AND url=? AND original_label=?",
                           (run_id, row["source_page"], row["url"], row["original_label"]))
            else:
                db.execute("UPDATE pdf_candidates SET url=? WHERE run_id=? AND source_page=? AND url=? AND original_label=?",
                           (normalized, run_id, row["source_page"], row["url"], row["original_label"]))

    @staticmethod
    def _reclassify_non_pdf_candidates(db, run_id: str) -> None:
        rows = db.execute("SELECT source_page,url,original_label,language FROM pdf_candidates WHERE run_id=? AND status IN ('pending','failed','blocked')", (run_id,)).fetchall()
        removed = 0
        for row in rows:
            if _is_pdf_candidate(row["url"], row["original_label"]):
                continue
            if _same_site(row["url"], row["source_page"]) and _is_html_source_path(urllib.parse.urlsplit(row["url"]).path):
                db.execute("INSERT OR IGNORE INTO frontier(run_id,url,language) VALUES(?,?,?)", (run_id, row["url"], row["language"]))
            db.execute("DELETE FROM pdf_candidates WHERE run_id=? AND source_page=? AND url=? AND original_label=?",
                       (run_id, row["source_page"], row["url"], row["original_label"]))
            removed += 1
        if removed:
            total = db.execute("SELECT pdf_candidates FROM crawl_runs WHERE id=?", (run_id,)).fetchone()[0]
            db.execute("UPDATE crawl_runs SET pdf_candidates=? WHERE id=?", (max(0, total - removed), run_id))

    def _verify_candidate(self, run_id: str, row) -> dict:
        with database(self.db_path) as db:
            cached_asset = db.execute("SELECT * FROM assets WHERE stable_key=?", (row["url"],)).fetchone()
        validators = (cached_asset["etag"], cached_asset["last_modified"]) if cached_asset else None
        info = verify_pdf(row["url"], self.timeout, self.delay, conditional=validators,
                          cached_asset=cached_asset, full_digest=self.full_digests)
        if not info:
            return {"error": "PDF candidate could not be verified"}
        _, _, asset_id = self._upsert_asset(run_id, row["source_page"], row["url"], row["original_label"], row["language"], info)
        return {"asset_id": asset_id}

    def _fetch_page(self, url: str, language: str) -> dict:
        try:
            with database(self.db_path) as db:
                cached = db.execute("SELECT * FROM source_pages WHERE url=?", (url,)).fetchone()
            parser = _robot_parser(url, self.timeout)
            if not parser.can_fetch(USER_AGENT, url):
                return {"blocked": "disallowed by robots.txt"}
            delay = max(self.delay, parser.crawl_delay(USER_AGENT) or 0)
            _wait_for_host(url, delay)
            validators = (cached["etag"], cached["last_modified"]) if cached and cached["parser_version"] == SOURCE_PARSER_VERSION else (None, None)
            status, body, headers, final_url = _fetch(url, self.timeout, 8 * 1024 * 1024, validators)
            if status == 304 and cached:
                return {"title": cached["page_title"], "links": json.loads(cached["links_json"]),
                        "final_url": cached["final_url"], "etag": cached["etag"],
                        "last_modified": cached["last_modified"], "content_hash": cached["content_hash"]}
            mime = headers.get_content_type().lower()
            if mime not in {"text/html", "application/xhtml+xml", "application/xml"}:
                return {"error": f"not an HTML source page ({mime})"}
            title, links = page_title(body, url)
            final_url = canonical_url(final_url)
            if not _same_site(url, final_url):
                return {"error": "source page redirected outside its seed host"}
            return {"title": title, "links": links, "final_url": final_url, "headers": headers,
                    "etag": headers.get("ETag"), "last_modified": headers.get("Last-Modified"),
                    "content_hash": hashlib.sha256(body).hexdigest()}
        except urllib.error.HTTPError as error:
            return {"error": f"HTTP {error.code} {error.reason}"}
        except (urllib.error.URLError, TimeoutError, OSError, ValueError) as error:
            return {"error": str(error)}

    def _upsert_asset(self, run_id: str, source_page: str, source_url: str, label: str, language: str, info: dict) -> tuple[bool, bool, str]:
        title, part_label, part_number = title_and_part(label, source_url)
        book_key = f"{language}|{source_page}|{title.casefold()}"
        book_id = stable_id("b", book_key)
        asset_key = canonical_url(source_url)
        asset_id = stable_id("a", asset_key)
        digest = info["digest"]
        revision = hashlib.sha256("|".join((info["etag"] or "", info["last_modified"] or "", str(info["byte_length"] or ""), digest)).encode()).hexdigest()[:20]
        with self._asset_lock, database(self.db_path) as db:
            prior = db.execute("SELECT id,book_id FROM assets WHERE stable_key=? OR final_url=? ORDER BY CASE WHEN stable_key=? THEN 0 ELSE 1 END LIMIT 1", (asset_key, info["final_url"], asset_key)).fetchone()
            if prior:
                asset_id = prior["id"]
                book_id = prior["book_id"]
            first_observation_this_run = db.execute("SELECT 1 FROM observations WHERE asset_id=? AND last_seen_run=? LIMIT 1", (asset_id, run_id)).fetchone() is None
            was_duplicate = prior is not None
            if prior:
                book_id = prior["book_id"]
                db.execute("UPDATE books SET status='published',missing_complete_runs=0,last_seen_at=CURRENT_TIMESTAMP WHERE id=?", (book_id,))
                db.execute("UPDATE assets SET final_url=?,byte_length=?,etag=?,last_modified=?,revision=?,digest=?,digest_verified=?,verified=1,last_seen_at=CURRENT_TIMESTAMP WHERE id=?", (info["final_url"], info["byte_length"], info["etag"], info["last_modified"], revision, digest, int(info["digest_verified"]), asset_id))
            else:
                db.execute("INSERT INTO books(id,stable_key,title,language,source_page,status,missing_complete_runs) VALUES(?,?,?,?,?,'published',0) ON CONFLICT(stable_key) DO UPDATE SET title=excluded.title,language=excluded.language,status='published',missing_complete_runs=0,last_seen_at=CURRENT_TIMESTAMP", (book_id, book_key, title, language, source_page))
                db.execute("INSERT INTO assets(id,stable_key,book_id,label,part_order,source_url,final_url,byte_length,etag,last_modified,revision,digest,digest_verified,verified) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1)", (asset_id, asset_key, book_id, part_label or None, part_number, source_url, info["final_url"], info["byte_length"], info["etag"], info["last_modified"], revision, digest, int(info["digest_verified"])))
            db.execute("INSERT INTO observations(source_page,original_label,asset_id,first_seen_run,last_seen_run) VALUES(?,?,?,?,?) ON CONFLICT(source_page,original_label,asset_id) DO UPDATE SET last_seen_run=excluded.last_seen_run", (source_page, label, asset_id, run_id, run_id))
            if label.strip():
                db.execute("INSERT OR IGNORE INTO book_variants(book_id,variant) VALUES(?,?)", (book_id, label.strip()))
            db.execute("INSERT INTO url_aliases(canonical_url,asset_id,final_url) VALUES(?,?,?) ON CONFLICT(canonical_url) DO UPDATE SET asset_id=excluded.asset_id,final_url=excluded.final_url", (asset_key, asset_id, info["final_url"]))
            host = _host(info["final_url"])
            source_host = _host(source_page)
            if host != source_host:
                db.execute("INSERT INTO external_hosts(hostname,verified_count,approved) VALUES(?,1,?) ON CONFLICT(hostname) DO UPDATE SET last_seen_at=CURRENT_TIMESTAMP,verified_count=verified_count+1,approved=MAX(external_hosts.approved,excluded.approved)", (host, int(host in self.allow_hosts)))
            if first_observation_this_run:
                db.execute("UPDATE crawl_runs SET indexed_assets=indexed_assets+1 WHERE id=?", (run_id,))
            db.commit()
        return not was_duplicate, was_duplicate, asset_id

    def _write_coverage(self, db, run_id: str, status: str) -> None:
        rows = db.execute("SELECT b.language,o.source_page,a.id asset_id,b.id book_id FROM observations o JOIN assets a ON a.id=o.asset_id JOIN books b ON b.id=a.book_id WHERE o.last_seen_run=?", (run_id,)).fetchall()
        languages: dict[str, dict[str, set[str]]] = {}
        sections: dict[str, dict[str, dict[str, set[str]]]] = {}
        for row in rows:
            language = row["language"]
            path = urllib.parse.unquote(urllib.parse.urlsplit(row["source_page"]).path).strip("/")
            section = path.rsplit("/", 1)[-1] if path else "home"
            section = re.sub(r"\.(?:html?|php|aspx?)$", "", section, flags=re.I).strip().casefold() or "home"
            languages.setdefault(language, {"books": set(), "assets": set()})
            languages[language]["books"].add(row["book_id"])
            languages[language]["assets"].add(row["asset_id"])
            sections.setdefault(language, {}).setdefault(section, {"books": set(), "assets": set()})
            sections[language][section]["books"].add(row["book_id"])
            sections[language][section]["assets"].add(row["asset_id"])
        language_counts = {lang: {kind: len(values) for kind, values in counts.items()} for lang, counts in languages.items()}
        section_counts = {lang: {name: {kind: len(values) for kind, values in counts.items()} for name, counts in section_map.items()}
                          for lang, section_map in sections.items()}
        exceptions = [{"url": row["url"], "error": row["error"], "sourcePage": row["source_page"],
                       "label": row["original_label"]} for row in db.execute(
            "SELECT url,error,NULL AS source_page,NULL AS original_label FROM frontier WHERE run_id=? AND status IN ('failed','blocked') "
            "UNION SELECT url,error,source_page,original_label FROM pdf_candidates WHERE run_id=? AND status IN ('failed','blocked') "
            "ORDER BY url,source_page", (run_id, run_id))]
        coverage_data = {"status": status, "languages": language_counts, "sections": section_counts,
                         "exceptions": exceptions, "exceptionCount": len(exceptions)}
        db.execute("UPDATE crawl_runs SET coverage_json=? WHERE id=?", (json.dumps(coverage_data, ensure_ascii=False), run_id))

    @staticmethod
    def report(db, run_id: str) -> dict:
        run = db.execute("SELECT * FROM crawl_runs WHERE id=?", (run_id,)).fetchone()
        return {key: run[key] for key in run.keys() if key != "seeds_json"} | {"seeds": json.loads(run["seeds_json"]), "coverage": json.loads(run["coverage_json"])}


def main() -> None:
    parser = argparse.ArgumentParser(description="Discover, verify and index source PDFs")
    parser.add_argument("--db", default=os.getenv("APPAMADA_DATABASE_URL", os.getenv("APPAMADA_DB_PATH", "data/catalog.sqlite3")))
    parser.add_argument("--resume", metavar="RUN_ID")
    parser.add_argument("--seed", action="append", help="URL optionally followed by :en or :my")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--timeout", type=float, default=20)
    parser.add_argument("--delay", type=float, default=0.4)
    parser.add_argument("--max-pages", type=int, help="Process at most this many pages in one invocation, then keep the run resumable")
    parser.add_argument("--approve-host", action="append", default=[], help="Approve a verified external PDF hostname for API delivery")
    parser.add_argument("--full-digests", action="store_true", help="Download each complete PDF during indexing and store its SHA-256 digest")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    crawler = Crawler(args.db, args.workers, args.timeout, args.delay, args.max_pages,
                      allow_hosts=args.approve_host, full_digests=args.full_digests)
    if args.resume:
        run_id = args.resume
    else:
        seeds = []
        if args.seed:
            for value in args.seed:
                url, _, lang = value.rpartition(":")
                if lang not in {"en", "my", "unknown"}:
                    url, lang = value, "unknown"
                seeds.append((url, lang))
        else:
            seeds = DEFAULT_SEEDS
        run_id = crawler.start(seeds)
        print(json.dumps({"runId": run_id, "status": "running"}))
    try:
        print(json.dumps(crawler.resume(run_id), ensure_ascii=False, indent=2))
    except KeyboardInterrupt:
        with database(args.db) as db:
            db.execute("UPDATE frontier SET status='pending' WHERE run_id=? AND status='in_progress'", (run_id,))
            db.execute("UPDATE crawl_runs SET status='interrupted' WHERE id=?", (run_id,))
        print(json.dumps({"runId": run_id, "status": "interrupted", "resume": f"python3 -m catalog.indexer --db {args.db} --resume {run_id}"}))
        raise


if __name__ == "__main__":
    main()
