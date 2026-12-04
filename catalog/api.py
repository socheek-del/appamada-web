from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, Iterable

from .db import database, is_database_error


class APIError(Exception):
    def __init__(self, status: int, code: str, message: str, headers: list[tuple[str, str]] | None = None):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message
        self.headers = headers or []


class ValidatedRedirectHandler(urllib.request.HTTPRedirectHandler):
    def __init__(self, allowed: Callable[[str], bool]):
        super().__init__()
        self.allowed = allowed

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not self.allowed(urllib.parse.urlsplit(newurl).hostname or ""):
            raise urllib.error.HTTPError(newurl, code, "redirect host is not approved", headers, fp)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _host_allowed(host: str, allowed: set[str]) -> bool:
    host = host.lower().rstrip(".")
    return any(host == item or host.endswith("." + item) for item in allowed)


def _safe_filename(url: str, title: str, asset_id: str) -> str:
    from urllib.parse import unquote
    name = unquote(urllib.parse.urlsplit(url).path.rsplit("/", 1)[-1]).strip()
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", name)
    if not name or not name.lower().endswith(".pdf"):
        base = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", title).strip(" .") or asset_id
        name = base[:120] + ".pdf"
    return name[:180]


def _content_disposition(name: str, attachment: bool) -> str:
    ascii_name = name.encode("ascii", "ignore").decode() or "book.pdf"
    ascii_name = re.sub(r'[^A-Za-z0-9._-]', "_", ascii_name)
    encoded = urllib.parse.quote(name, safe="")
    kind = "attachment" if attachment else "inline"
    return f"{kind}; filename=\"{ascii_name}\"; filename*=UTF-8''{encoded}"


def _range(value: str | None, length: int | None) -> tuple[int, int] | None:
    if not value:
        return None
    if not length or not re.fullmatch(r"bytes=\d*-\d*", value.strip()):
        raise ValueError("invalid byte range")
    first, last = value.strip()[6:].split("-", 1)
    if not first and not last:
        raise ValueError("empty byte range")
    if not first:
        suffix = int(last)
        if suffix <= 0:
            raise ValueError("invalid suffix range")
        start, end = max(0, length - suffix), length - 1
    else:
        start = int(first)
        end = int(last) if last else length - 1
    if start >= length or end < start:
        raise ValueError("range not satisfiable")
    return start, min(end, length - 1)


class CatalogApplication:
    def __init__(self, db_path: str | Path, *, web_origin: str | None = None,
                 allowed_asset_hosts: Iterable[str] | None = None, cursor_secret: str | None = None):
        self.db_path = str(db_path)
        self.web_origin = web_origin or os.getenv("APPAMADA_WEB_ORIGIN", "*")
        hosts = allowed_asset_hosts or os.getenv("APPAMADA_ASSET_HOSTS", "dhammadownload.com,www.dhammadownload.com").split(",")
        self.allowed_asset_hosts = {item.strip().lower().rstrip(".") for item in hosts if item.strip()}
        self.cursor_secret = (cursor_secret or os.getenv("APPAMADA_CURSOR_SECRET", "appamada-catalog-cursor-v1")).encode()

    def __call__(self, environ, start_response):
        method = environ.get("REQUEST_METHOD", "GET").upper()
        path = urllib.parse.unquote(environ.get("PATH_INFO", "/"))
        cors = self._cors_headers(environ)
        if method == "OPTIONS":
            return self._respond(start_response, 204, b"", cors + [("Access-Control-Allow-Methods", "GET, HEAD, POST, OPTIONS"),
                ("Access-Control-Allow-Headers", "Content-Type, Range, If-Range, If-None-Match"), ("Access-Control-Max-Age", "86400")])
        try:
            if path == "/healthz" and method in {"GET", "HEAD"}:
                with database(self.db_path) as db:
                    db.execute("SELECT 1").fetchone()
                return self._json(start_response, 200, {"status": "ok", "apiVersion": "v1"}, cors, method)
            if path == "/v1/books" and method in {"GET", "HEAD"}:
                return self._list_books(environ, start_response, cors)
            if path.startswith("/v1/books/") and method in {"GET", "HEAD"}:
                return self._book_detail(path.split("/")[-1], start_response, cors, method)
            if path == "/v1/book-reports" and method == "POST":
                return self._create_report(environ, start_response, cors)
            if path.startswith("/v1/assets/") and method in {"GET", "HEAD"}:
                return self._asset(environ, path, start_response, cors, method)
            raise APIError(404, "not_found", "No API resource exists at this path.")
        except APIError as error:
            return self._json(start_response, error.status, {"error": {"code": error.code, "message": error.message}}, cors + error.headers, method)
        except (ValueError, json.JSONDecodeError) as error:
            return self._json(start_response, 400, {"error": {"code": "bad_request", "message": str(error)}}, cors, method)
        except Exception as error:
            if not is_database_error(error):
                raise
            return self._json(start_response, 503, {"error": {"code": "catalog_unavailable", "message": "The catalog is temporarily unavailable."}}, cors, method)

    def _cors_headers(self, environ) -> list[tuple[str, str]]:
        request_origin = environ.get("HTTP_ORIGIN")
        allowed_origin = self.web_origin if self.web_origin != "*" else "*"
        if self.web_origin != "*" and request_origin and request_origin != self.web_origin:
            return [("Vary", "Origin")]
        headers = [("Access-Control-Allow-Origin", allowed_origin), ("Vary", "Origin"),
                   ("Access-Control-Expose-Headers", "Accept-Ranges, Content-Range, Content-Disposition, ETag, X-Book-Revision"),
                   ("X-Content-Type-Options", "nosniff")]
        return headers

    @staticmethod
    def _respond(start_response, status: int, body: bytes | Iterable[bytes], headers: list[tuple[str, str]]):
        phrase = {200: "OK", 201: "Created", 204: "No Content", 206: "Partial Content", 304: "Not Modified",
                  400: "Bad Request", 404: "Not Found", 409: "Conflict", 410: "Gone", 416: "Range Not Satisfiable",
                  500: "Internal Server Error", 502: "Bad Gateway", 503: "Service Unavailable"}.get(status, "Error")
        start_response(f"{status} {phrase}", headers)
        return [body] if isinstance(body, bytes) else body

    def _json(self, start_response, status: int, data: dict, headers: list[tuple[str, str]], method: str = "GET"):
        body = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        response_headers = headers + [("Content-Type", "application/json; charset=utf-8"), ("Content-Length", str(len(body)))]
        return self._respond(start_response, status, b"" if method == "HEAD" else body, response_headers)

    def _query(self, environ) -> dict[str, list[str]]:
        return urllib.parse.parse_qs(environ.get("QUERY_STRING", ""), keep_blank_values=True)

    def _sign_cursor(self, payload: dict) -> str:
        raw = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
        signature = hmac.new(self.cursor_secret, raw, hashlib.sha256).digest()[:16]
        return base64.urlsafe_b64encode(raw + signature).decode().rstrip("=")

    def _read_cursor(self, token: str) -> dict:
        try:
            raw = base64.urlsafe_b64decode(token + "=" * (-len(token) % 4))
            payload, signature = raw[:-16], raw[-16:]
            expected = hmac.new(self.cursor_secret, payload, hashlib.sha256).digest()[:16]
            if not hmac.compare_digest(signature, expected):
                raise ValueError("invalid cursor signature")
            result = json.loads(payload)
            if set(result) != {"version", "snapshot", "offset", "query", "limit"} or result["version"] != 1:
                raise ValueError("unsupported cursor")
            return result
        except (ValueError, TypeError, json.JSONDecodeError) as error:
            raise APIError(400, "invalid_cursor", "The catalog cursor is invalid or expired.") from error

    @staticmethod
    def _book_payload(db, book_id: str) -> dict | None:
        book = db.execute("SELECT * FROM books WHERE id=?", (book_id,)).fetchone()
        if not book or book["status"] == "withdrawn":
            return None
        assets = db.execute("SELECT * FROM assets WHERE book_id=? AND verified=1 ORDER BY part_order, id", (book_id,)).fetchall()
        rows = db.execute("SELECT DISTINCT source_page FROM observations WHERE asset_id IN (SELECT id FROM assets WHERE book_id=?) ORDER BY source_page", (book_id,)).fetchall()
        variants = db.execute("SELECT variant FROM book_variants WHERE book_id=? ORDER BY variant", (book_id,)).fetchall()
        return {"id": book["id"], "title": book["title"], "author": book["author"], "language": book["language"],
            "status": book["status"], "sourcePage": book["source_page"], "sourcePages": [row["source_page"] for row in rows],
            "variants": [row["variant"] for row in variants],
            "assets": [{"id": item["id"], "label": item["label"], "revision": item["revision"],
                "filename": _safe_filename(item["final_url"], book["title"], item["id"]),
                "pdfPath": f"/v1/assets/{item['id']}/revisions/{item['revision']}/pdf",
                "byteLength": item["byte_length"], "verified": bool(item["verified"])} for item in assets]}

    def _list_books(self, environ, start_response, cors):
        query_args = self._query(environ)
        q = (query_args.get("q", [""])[0] or "").strip()[:300]
        try:
            limit = int(query_args.get("limit", ["50"])[0])
        except ValueError as error:
            raise APIError(400, "invalid_limit", "limit must be an integer from 1 to 100.") from error
        if limit < 1 or limit > 100:
            raise APIError(400, "invalid_limit", "limit must be an integer from 1 to 100.")
        token = query_args.get("cursor", [None])[0]
        snapshot_cutoff = datetime.now(timezone.utc) - timedelta(days=1)
        if not str(self.db_path).startswith(("postgres://", "postgresql://")):
            snapshot_cutoff = snapshot_cutoff.strftime("%Y-%m-%d %H:%M:%S")
        with database(self.db_path) as db:
            if token:
                cursor = self._read_cursor(token)
                if cursor["query"] != q.casefold() or cursor["limit"] != limit:
                    raise APIError(400, "cursor_query_mismatch", "The cursor belongs to a different query or page size.")
                snap = db.execute("SELECT items_json FROM catalog_snapshots WHERE id=? AND query=? AND created_at >= ?", (cursor["snapshot"], q.casefold(), snapshot_cutoff)).fetchone()
                if not snap:
                    raise APIError(400, "invalid_cursor", "The catalog cursor is invalid or expired.")
                items, offset = json.loads(snap["items_json"]), cursor["offset"]
            else:
                rows = db.execute("SELECT id,title,author FROM books WHERE status='published' ORDER BY title COLLATE NOCASE,id").fetchall()
                needle = q.casefold()
                items = []
                for row in rows:
                    terms = [row["title"] or "", row["author"] or ""]
                    terms.extend(item[0] for item in db.execute("SELECT variant FROM book_variants WHERE book_id=?", (row["id"],)))
                    if not needle or any(needle in term.casefold() for term in terms):
                        payload = self._book_payload(db, row["id"])
                        if payload:
                            items.append(payload)
                snapshot_id = str(uuid.uuid4())
                db.execute("DELETE FROM catalog_snapshots WHERE created_at < ?", (snapshot_cutoff,))
                db.execute("INSERT INTO catalog_snapshots(id,query,items_json) VALUES(?,?,?)", (snapshot_id, q.casefold(), json.dumps(items, ensure_ascii=False, separators=(",", ":"))))
                offset = 0
                cursor = {"version": 1, "snapshot": snapshot_id, "offset": 0, "query": q.casefold(), "limit": limit}
            page_items = items[offset:offset + limit]
            next_offset = offset + len(page_items)
            next_cursor = None
            if next_offset < len(items):
                next_cursor = self._sign_cursor({"version": 1, "snapshot": cursor["snapshot"], "offset": next_offset, "query": q.casefold(), "limit": limit})
        return self._json(start_response, 200, {"items": page_items, "nextCursor": next_cursor}, cors, environ.get("REQUEST_METHOD", "GET"))

    def _book_detail(self, book_id: str, start_response, cors, method: str):
        if not book_id:
            raise APIError(404, "not_found", "This book does not exist.")
        with database(self.db_path) as db:
            row = db.execute("SELECT status FROM books WHERE id=?", (book_id,)).fetchone()
            if not row:
                raise APIError(404, "not_found", "This book does not exist.")
            if row["status"] == "withdrawn":
                raise APIError(410, "book_withdrawn", "This book is no longer available.")
            result = self._book_payload(db, book_id)
        return self._json(start_response, 200, result, cors, method)

    def _create_report(self, environ, start_response, cors):
        try:
            size = int(environ.get("CONTENT_LENGTH") or 0)
        except ValueError as error:
            raise APIError(400, "invalid_body", "The report body is invalid.") from error
        if size < 1 or size > 16_384:
            raise APIError(400, "invalid_body", "The report must contain a JSON body under 16 KB.")
        try:
            data = json.loads(environ["wsgi.input"].read(size))
        except (KeyError, json.JSONDecodeError, UnicodeDecodeError) as error:
            raise APIError(400, "invalid_body", "The report body must be valid JSON.") from error
        if not isinstance(data, dict):
            raise APIError(400, "invalid_report", "The report must be a JSON object.")
        book_id, asset_id, revision, issue = (data.get(key) for key in ("bookId", "assetId", "revision", "issue"))
        if not isinstance(book_id, str) or not isinstance(issue, str) or issue not in {"broken-file", "wrong-volume", "missing-pages"}:
            raise APIError(400, "invalid_report", "A book ID and supported issue category are required.")
        if not isinstance(asset_id, str) or not isinstance(revision, str):
            raise APIError(400, "invalid_report", "A report must identify the affected PDF revision.")
        message = str(data.get("message") or "").strip()[:2000]
        with database(self.db_path) as db:
            book = db.execute("SELECT status FROM books WHERE id=?", (book_id,)).fetchone()
            if not book:
                raise APIError(404, "book_not_found", "This book does not exist.")
            if asset_id:
                asset = db.execute("SELECT book_id,revision FROM assets WHERE id=?", (asset_id,)).fetchone()
                if not asset or asset["book_id"] != book_id:
                    raise APIError(404, "asset_not_found", "This PDF does not belong to the selected book.")
                if revision and revision != asset["revision"]:
                    raise APIError(409, "revision_changed", "This PDF changed. Refresh the book details and try again.")
            receipt_id = db.execute("INSERT INTO book_reports(book_id,asset_id,revision,issue,message) VALUES(?,?,?,?,?) RETURNING id", (book_id, asset_id, revision, issue, message or None)).fetchone()["id"]
        return self._json(start_response, 201, {"received": True, "reportId": receipt_id}, cors, "POST")

    def _asset(self, environ, path: str, start_response, cors, method: str):
        parts = path.strip("/").split("/")
        if len(parts) != 6 or parts[0] != "v1" or parts[1] != "assets" or parts[3] != "revisions" or parts[5] != "pdf":
            raise APIError(404, "not_found", "This PDF revision does not exist.")
        asset_id, revision = parts[2], parts[4]
        with database(self.db_path) as db:
            asset = db.execute("SELECT a.*,b.title,b.status FROM assets a JOIN books b ON b.id=a.book_id WHERE a.id=?", (asset_id,)).fetchone()
            if not asset or not asset["verified"] or asset["status"] == "withdrawn":
                raise APIError(404, "asset_not_found", "This PDF does not exist.")
            if asset["revision"] != revision:
                raise APIError(410, "revision_unavailable", "This PDF revision is no longer available. Refresh the book details.")
            hosts = set(self.allowed_asset_hosts)
            hosts.update(row[0].lower() for row in db.execute("SELECT hostname FROM external_hosts WHERE approved=1"))
            url = asset["final_url"]
            total = asset["byte_length"]
            expected_digest = asset["digest"]
            digest_verified = bool(asset["digest_verified"])
            expected_etag = asset["etag"]
            expected_modified = asset["last_modified"]
            name = _safe_filename(url, asset["title"], asset_id)
            etag = f'"{revision}"'
        if not _host_allowed(urllib.parse.urlsplit(url).hostname or "", hosts):
            raise APIError(502, "unapproved_asset_host", "The PDF source host has not been approved for delivery.")
        request_headers = {"User-Agent": "AppamadaCatalogAPI/1.0"}
        incoming_range = environ.get("HTTP_RANGE")
        if_range = environ.get("HTTP_IF_RANGE")
        if incoming_range and (not if_range or if_range == etag):
            try:
                byte_range = _range(incoming_range, total)
            except ValueError as error:
                raise APIError(416, "invalid_range", "This byte range is outside the available PDF.", [("Content-Range", f"bytes */{total or 0}")]) from error
            request_headers["Range"] = f"bytes={byte_range[0]}-{byte_range[1]}"
        else:
            byte_range = None
        if environ.get("HTTP_IF_NONE_MATCH") == etag and not incoming_range:
            return self._respond(start_response, 304, b"", cors + [("ETag", etag), ("X-Book-Revision", revision)])
        opener = urllib.request.build_opener(ValidatedRedirectHandler(lambda host: _host_allowed(host, hosts)))
        # If the source does not provide usable validators, verify its full digest
        # before returning any bytes under this immutable catalog revision.
        digest_required = not expected_etag and not expected_modified
        if digest_required and not digest_verified:
            raise APIError(503, "source_unverifiable", "This PDF needs a full content digest before it can be served safely.")
        if digest_required:
            request_headers.pop("Range", None)
        request = urllib.request.Request(url, headers=request_headers)
        try:
            upstream = opener.open(request, timeout=30)
        except urllib.error.HTTPError as error:
            status = 502 if error.code < 500 else 503
            code = "upstream_rejected" if status == 502 else "upstream_unavailable"
            message = "The PDF source rejected this request." if status == 502 else "The PDF source is temporarily unavailable. Try again later."
            raise APIError(status, code, message) from error
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            raise APIError(503, "upstream_unavailable", "The PDF source is temporarily unavailable. Try again later.") from error
        final_host = urllib.parse.urlsplit(upstream.geturl()).hostname or ""
        if not _host_allowed(final_host, hosts):
            upstream.close()
            raise APIError(502, "unapproved_asset_host", "The PDF redirect host has not been approved for delivery.")
        upstream_status = getattr(upstream, "status", 200)
        source_etag = upstream.headers.get("ETag")
        source_modified = upstream.headers.get("Last-Modified")
        if expected_etag and source_etag and expected_etag != source_etag or expected_modified and source_modified and expected_modified != source_modified:
            upstream.close()
            raise APIError(410, "revision_unavailable", "The source PDF changed. Refresh the book details for its current revision.")
        validated_by_header = bool(expected_etag and source_etag == expected_etag) or bool(expected_modified and source_modified == expected_modified)
        if not validated_by_header:
            if not digest_verified:
                upstream.close()
                raise APIError(503, "source_unverifiable", "The source no longer returns a matching validator. Reindex this PDF before serving it.")
            if byte_range and upstream_status == 206:
                upstream.close()
                request_headers.pop("Range", None)
                try:
                    upstream = opener.open(urllib.request.Request(url, headers=request_headers), timeout=30)
                except (urllib.error.URLError, TimeoutError, OSError) as error:
                    raise APIError(503, "upstream_unavailable", "The PDF source is temporarily unavailable. Try again later.") from error
                upstream_status = getattr(upstream, "status", 200)
            staged = tempfile.SpooledTemporaryFile(max_size=8 * 1024 * 1024, mode="w+b")
            digest = hashlib.sha256()
            length = 0
            while True:
                chunk = upstream.read(1024 * 1024)
                if not chunk:
                    break
                staged.write(chunk)
                digest.update(chunk)
                length += len(chunk)
            upstream.close()
            if digest.hexdigest() != expected_digest or total is not None and length != total:
                staged.close()
                raise APIError(410, "revision_unavailable", "The source PDF changed. Refresh the book details for its current revision.")
            staged.seek(0)
            upstream = staged
            upstream_status = 200
        if byte_range and upstream_status == 206:
            content_range = upstream.headers.get("Content-Range", "")
            expected_range = f"bytes {byte_range[0]}-{byte_range[1]}/{total}"
            if content_range != expected_range:
                upstream.close()
                raise APIError(502, "invalid_upstream_range", "The PDF source returned an invalid byte range.")
        source_length = upstream.headers.get("Content-Length") if hasattr(upstream, "headers") else None
        if not byte_range and total is not None and source_length and source_length.isdigit() and int(source_length) != total:
            upstream.close()
            raise APIError(410, "revision_unavailable", "The source PDF changed. Refresh the book details for its current revision.")
        status = 206 if byte_range else 200
        headers = cors + [("Content-Type", "application/pdf"), ("Accept-Ranges", "bytes"), ("ETag", etag),
            ("X-Book-Revision", revision), ("Content-Disposition", _content_disposition(name, "1" in urllib.parse.parse_qs(environ.get("QUERY_STRING", "")).get("download", []))),
            ("Cache-Control", "private, no-cache")]
        if byte_range:
            start, end = byte_range
            headers.extend([("Content-Range", f"bytes {start}-{end}/{total}"), ("Content-Length", str(end - start + 1))])
        elif total is not None:
            headers.append(("Content-Length", str(total)))
        if method == "HEAD":
            upstream.close()
            return self._respond(start_response, status, b"", headers)

        def body():
            try:
                if byte_range and upstream_status != 206:
                    remaining_skip = byte_range[0]
                    while remaining_skip:
                        skipped = upstream.read(min(1024 * 1024, remaining_skip))
                        if not skipped:
                            return
                        remaining_skip -= len(skipped)
                    remaining = byte_range[1] - byte_range[0] + 1
                    while remaining:
                        chunk = upstream.read(min(1024 * 1024, remaining))
                        if not chunk:
                            return
                        remaining -= len(chunk)
                        yield chunk
                else:
                    while True:
                        chunk = upstream.read(1024 * 1024)
                        if not chunk:
                            break
                        yield chunk
            finally:
                upstream.close()
        return self._respond(start_response, status, body(), headers)
