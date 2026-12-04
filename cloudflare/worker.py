"""Cloudflare Worker implementation of the Appamāda v1 catalog contract."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import urllib.parse
import uuid
from datetime import datetime, timedelta, timezone

from js import Headers, Object, Response as JSResponse, fetch
from pyodide.ffi import to_js as _to_js
from workers import WorkerEntrypoint


class APIError(Exception):
    def __init__(self, status: int, code: str, message: str, headers: dict[str, str] | None = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.headers = headers or {}


def to_js(value):
    return _to_js(value, dict_converter=Object.fromEntries)


def _converted(value):
    return value.to_py() if hasattr(value, "to_py") else value


def _host_allowed(host: str, allowed: set[str]) -> bool:
    host = host.lower().rstrip(".")
    return any(host == item or host.endswith("." + item) for item in allowed)


def _safe_filename(url: str, title: str, asset_id: str) -> str:
    name = urllib.parse.unquote(urllib.parse.urlsplit(url).path.rsplit("/", 1)[-1]).strip()
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", name)
    if not name or not name.lower().endswith(".pdf"):
        base = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", title).strip(" .") or asset_id
        name = base[:120] + ".pdf"
    return name[:180]


def _content_disposition(name: str, attachment: bool) -> str:
    ascii_name = name.encode("ascii", "ignore").decode() or "book.pdf"
    ascii_name = re.sub(r"[^A-Za-z0-9._-]", "_", ascii_name)
    encoded = urllib.parse.quote(name, safe="")
    kind = "attachment" if attachment else "inline"
    return f"{kind}; filename=\"{ascii_name}\"; filename*=UTF-8''{encoded}"


def _byte_range(value: str | None, length: int | None) -> tuple[int, int] | None:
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


def _cursor_secret(env) -> bytes:
    return str(getattr(env, "APPAMADA_CURSOR_SECRET", "appamada-catalog-cursor-v1")).encode()


def _sign_cursor(payload: dict, secret: bytes) -> str:
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    signature = hmac.new(secret, raw, hashlib.sha256).digest()[:16]
    return base64.urlsafe_b64encode(raw + signature).decode().rstrip("=")


def _read_cursor(token: str, secret: bytes) -> dict:
    try:
        raw = base64.urlsafe_b64decode(token + "=" * (-len(token) % 4))
        payload, signature = raw[:-16], raw[-16:]
        expected = hmac.new(secret, payload, hashlib.sha256).digest()[:16]
        if not hmac.compare_digest(signature, expected):
            raise ValueError("invalid cursor signature")
        result = json.loads(payload)
        if (set(result) != {"version", "snapshot", "offset", "query", "limit"}
                or result["version"] != 1
                or not isinstance(result["offset"], int)
                or result["offset"] < 0):
            raise ValueError("unsupported cursor")
        return result
    except (ValueError, TypeError, json.JSONDecodeError) as error:
        raise APIError(400, "invalid_cursor", "The catalog cursor is invalid or expired.") from error


def _json_response(status: int, data: dict, headers: dict[str, str] | None = None):
    response_headers = Headers.new()
    response_headers.set("Content-Type", "application/json; charset=utf-8")
    for key, value in (headers or {}).items():
        response_headers.set(key, str(value))
    options = Object.new()
    options.status = status
    options.headers = response_headers
    return JSResponse.new(json.dumps(data, ensure_ascii=False, separators=(",", ":")), options)


class Default(WorkerEntrypoint):
    async def _all(self, sql: str, *params):
        statement = self.env.DB.prepare(sql)
        if params:
            statement = statement.bind(*params)
        result = await statement.all()
        return _converted(result.results)

    async def _first(self, sql: str, *params):
        rows = await self._all(sql, *params)
        return rows[0] if rows else None

    async def _batch(self, statements):
        result = await self.env.DB.batch(statements)
        return [_converted(result[index].results) for index in range(len(result))]

    def _cors(self, request):
        configured = str(getattr(self.env, "APPAMADA_WEB_ORIGIN", "*")).strip()
        origin = request.headers.get("Origin")
        if configured != "*" and origin and configured != origin:
            return {"Vary": "Origin"}
        return {
            "Access-Control-Allow-Origin": configured,
            "Vary": "Origin",
            "Access-Control-Expose-Headers": "Accept-Ranges, Content-Range, Content-Disposition, ETag, X-Book-Revision",
            "X-Content-Type-Options": "nosniff",
        }

    async def fetch(self, request):
        method = str(request.method).upper()
        url = urllib.parse.urlsplit(str(request.url))
        path = urllib.parse.unquote(url.path)
        cors = self._cors(request)
        if method == "OPTIONS":
            headers = dict(cors)
            headers.update({
                "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
                "Access-Control-Allow-Headers": "Content-Type, Range, If-Range, If-None-Match",
                "Access-Control-Max-Age": "86400",
            })
            options = Object.new()
            options.status = 204
            options.headers = to_js(headers)
            return JSResponse.new(None, options)
        if path != "/healthz" and not path.startswith("/v1/"):
            return await self.env.ASSETS.fetch(request)
        try:
            if path == "/healthz" and method in {"GET", "HEAD"}:
                await self._first("SELECT 1 AS ok")
                return _json_response(200, {"status": "ok", "apiVersion": "v1"}, cors)
            if path == "/v1/books" and method in {"GET", "HEAD"}:
                return await self._list_books(url.query, cors, method)
            if path.startswith("/v1/books/") and method in {"GET", "HEAD"}:
                book_id = path.removeprefix("/v1/books/").strip("/")
                if "/" in book_id:
                    raise APIError(404, "not_found", "This book does not exist.")
                return await self._book_detail(book_id, cors, method)
            if path == "/v1/book-reports" and method == "POST":
                return await self._create_report(request, cors)
            if path.startswith("/v1/assets/") and method in {"GET", "HEAD"}:
                return await self._asset(request, path, url.query, cors, method)
            raise APIError(404, "not_found", "No API resource exists at this path.")
        except APIError as error:
            headers = dict(cors)
            headers.update(error.headers)
            return _json_response(error.status, {"error": {"code": error.code, "message": error.message}}, headers)
        except (ValueError, json.JSONDecodeError) as error:
            return _json_response(400, {"error": {"code": "bad_request", "message": str(error)}}, cors)
        except Exception as error:
            print(f"Appamāda API failure: {error}")
            return _json_response(503, {
                "error": {"code": "catalog_unavailable", "message": "The catalog is temporarily unavailable."}
            }, cors)

    async def _book_payloads(self, book_ids: list[str]):
        if not book_ids:
            return []
        placeholders = ",".join("?" for _ in book_ids)
        statements = [
            self.env.DB.prepare(f"SELECT * FROM books WHERE id IN ({placeholders}) AND status!='withdrawn'").bind(*book_ids),
            self.env.DB.prepare(f"SELECT * FROM assets WHERE book_id IN ({placeholders}) AND verified=1 ORDER BY part_order,id").bind(*book_ids),
            self.env.DB.prepare(f"SELECT DISTINCT a.book_id,o.source_page FROM observations o JOIN assets a ON a.id=o.asset_id WHERE a.book_id IN ({placeholders}) ORDER BY o.source_page").bind(*book_ids),
            self.env.DB.prepare(f"SELECT book_id,variant FROM book_variants WHERE book_id IN ({placeholders}) ORDER BY variant").bind(*book_ids),
        ]
        books, assets, sources, variants = await self._batch(statements)
        assets_by_book: dict[str, list] = {}
        sources_by_book: dict[str, list] = {}
        variants_by_book: dict[str, list] = {}
        for row in assets:
            assets_by_book.setdefault(row["book_id"], []).append(row)
        for row in sources:
            sources_by_book.setdefault(row["book_id"], []).append(row["source_page"])
        for row in variants:
            variants_by_book.setdefault(row["book_id"], []).append(row["variant"])
        book_by_id = {row["id"]: row for row in books}
        output = []
        for book_id in book_ids:
            book = book_by_id.get(book_id)
            if not book:
                continue
            book_assets = assets_by_book.get(book_id, [])
            output.append({
                "id": book["id"], "title": book["title"], "author": book["author"],
                "language": book["language"], "status": book["status"],
                "sourcePage": book["source_page"], "sourcePages": sources_by_book.get(book_id, []),
                "variants": variants_by_book.get(book_id, []),
                "assets": [{
                    "id": item["id"], "label": item["label"], "revision": item["revision"],
                    "filename": _safe_filename(item["final_url"], book["title"], item["id"]),
                    "pdfPath": f"/v1/assets/{item['id']}/revisions/{item['revision']}/pdf",
                    "byteLength": item["byte_length"], "verified": bool(item["verified"]),
                } for item in book_assets],
            })
        return output

    async def _list_books(self, query_string: str, cors: dict[str, str], method: str):
        args = urllib.parse.parse_qs(query_string, keep_blank_values=True)
        query = (args.get("q", [""])[0] or "").strip()[:300]
        try:
            limit = int(args.get("limit", ["50"])[0])
        except ValueError as error:
            raise APIError(400, "invalid_limit", "limit must be an integer from 1 to 100.") from error
        if limit < 1 or limit > 100:
            raise APIError(400, "invalid_limit", "limit must be an integer from 1 to 100.")

        token = args.get("cursor", [None])[0]
        secret = _cursor_secret(self.env)
        if token:
            cursor = _read_cursor(token, secret)
            if cursor["query"] != query.casefold() or cursor["limit"] != limit:
                raise APIError(400, "cursor_query_mismatch", "The cursor belongs to a different query or page size.")
            snapshot_id, offset = cursor["snapshot"], cursor["offset"]
            snapshot = await self._first(
                "SELECT items_json FROM catalog_snapshots WHERE id=? AND query=? AND created_at >= datetime('now','-1 day')",
                snapshot_id, query.casefold(),
            )
            if not snapshot:
                raise APIError(400, "invalid_cursor", "The catalog cursor is invalid or expired.")
            items_json = snapshot["items_json"]
        else:
            needle = query.casefold()
            ids_row = await self._first(
                "SELECT json_group_array(id) AS items_json FROM ("
                "SELECT b.id AS id FROM books b WHERE b.status='published' AND ("
                "?='' OR instr(lower(coalesce(b.title,'')),lower(?))>0 OR "
                "instr(lower(coalesce(b.author,'')),lower(?))>0 OR EXISTS ("
                "SELECT 1 FROM book_variants v WHERE v.book_id=b.id AND instr(lower(v.variant),lower(?))>0)) "
                "ORDER BY lower(b.title),b.id)",
                needle, needle, needle, needle,
            )
            items_json = ids_row["items_json"] if ids_row and ids_row["items_json"] else "[]"
            snapshot_id = str(uuid.uuid4())
            await self.env.DB.prepare("DELETE FROM catalog_snapshots WHERE created_at < datetime('now','-1 day')").run()
            await self.env.DB.prepare(
                "INSERT INTO catalog_snapshots(id,query,items_json) VALUES(?,?,?)"
            ).bind(snapshot_id, query.casefold(), items_json).run()
            offset = 0

        total_row = await self._first("SELECT json_array_length(?) AS total", items_json)
        total = int(total_row["total"] if total_row and total_row["total"] is not None else 0)
        id_rows = await self._all(
            "SELECT value AS id FROM json_each(?) ORDER BY CAST(key AS INTEGER) LIMIT ? OFFSET ?",
            items_json, limit, offset,
        )
        page_ids = [row["id"] for row in id_rows]
        page_items = await self._book_payloads(page_ids)
        next_offset = offset + len(page_ids)
        next_cursor = None
        if next_offset < total:
            next_cursor = _sign_cursor({
                "version": 1, "snapshot": snapshot_id, "offset": next_offset,
                "query": query.casefold(), "limit": limit,
            }, secret)
        response = _json_response(200, {"items": page_items, "nextCursor": next_cursor}, cors)
        if method == "HEAD":
            return JSResponse.new(None, to_js({"status": 200, "headers": response.headers}))
        return response

    async def _book_detail(self, book_id: str, cors: dict[str, str], method: str):
        if not book_id:
            raise APIError(404, "not_found", "This book does not exist.")
        book = await self._first("SELECT status FROM books WHERE id=?", book_id)
        if not book:
            raise APIError(404, "not_found", "This book does not exist.")
        if book["status"] == "withdrawn":
            raise APIError(410, "book_withdrawn", "This book is no longer available.")
        payloads = await self._book_payloads([book_id])
        if not payloads:
            raise APIError(404, "not_found", "This book does not exist.")
        response = _json_response(200, payloads[0], cors)
        if method == "HEAD":
            return JSResponse.new(None, to_js({"status": 200, "headers": response.headers}))
        return response

    async def _create_report(self, request, cors: dict[str, str]):
        length = request.headers.get("Content-Length")
        try:
            size = int(length or 0)
        except ValueError as error:
            raise APIError(400, "invalid_body", "The report body is invalid.") from error
        if size > 16_384:
            raise APIError(400, "invalid_body", "The report must contain a JSON body under 16 KB.")
        try:
            raw = str(await request.text())
            if len(raw.encode("utf-8")) > 16_384 or not raw:
                raise ValueError("body size")
            data = json.loads(raw)
        except (ValueError, json.JSONDecodeError) as error:
            raise APIError(400, "invalid_body", "The report body must be valid JSON under 16 KB.") from error
        if not isinstance(data, dict):
            raise APIError(400, "invalid_report", "The report must be a JSON object.")
        book_id, asset_id, revision, issue = (data.get(key) for key in ("bookId", "assetId", "revision", "issue"))
        if not isinstance(book_id, str) or not isinstance(issue, str) or issue not in {"broken-file", "wrong-volume", "missing-pages"}:
            raise APIError(400, "invalid_report", "A book ID and supported issue category are required.")
        if not isinstance(asset_id, str) or not isinstance(revision, str):
            raise APIError(400, "invalid_report", "A report must identify the affected PDF revision.")
        message = str(data.get("message") or "").strip()[:2000]
        book = await self._first("SELECT status FROM books WHERE id=?", book_id)
        if not book:
            raise APIError(404, "book_not_found", "This book does not exist.")
        asset = await self._first("SELECT book_id,revision FROM assets WHERE id=?", asset_id)
        if not asset or asset["book_id"] != book_id:
            raise APIError(404, "asset_not_found", "This PDF does not belong to the selected book.")
        if revision != asset["revision"]:
            raise APIError(409, "revision_changed", "This PDF changed. Refresh the book details and try again.")
        inserted = await self._all(
            "INSERT INTO book_reports(book_id,asset_id,revision,issue,message) VALUES(?,?,?,?,?) RETURNING id",
            book_id, asset_id, revision, issue, message or None,
        )
        return _json_response(201, {"received": True, "reportId": inserted[0]["id"]}, cors)

    async def _redirected_fetch(self, url: str, headers: dict[str, str], allowed: set[str], method: str):
        current = url
        for _ in range(6):
            init = to_js({"method": method, "headers": headers, "redirect": "manual"})
            try:
                upstream = await fetch(current, init)
            except Exception as error:
                raise APIError(503, "upstream_unavailable", "The PDF source is temporarily unavailable. Try again later.") from error
            status = int(upstream.status)
            if status not in {301, 302, 303, 307, 308}:
                final_url = str(upstream.url or current)
                if not _host_allowed(urllib.parse.urlsplit(final_url).hostname or "", allowed):
                    raise APIError(502, "unapproved_asset_host", "The PDF redirect host has not been approved for delivery.")
                return upstream
            location = upstream.headers.get("Location")
            if not location:
                raise APIError(502, "invalid_upstream_redirect", "The PDF source returned an invalid redirect.")
            next_url = urllib.parse.urljoin(current, str(location))
            parsed = urllib.parse.urlsplit(next_url)
            if parsed.scheme not in {"http", "https"} or not _host_allowed(parsed.hostname or "", allowed):
                raise APIError(502, "unapproved_asset_host", "The PDF redirect host has not been approved for delivery.")
            current = next_url
        raise APIError(502, "too_many_upstream_redirects", "The PDF source returned too many redirects.")

    async def _asset(self, request, path: str, query_string: str, cors: dict[str, str], method: str):
        parts = path.strip("/").split("/")
        if len(parts) != 6 or parts[0] != "v1" or parts[1] != "assets" or parts[3] != "revisions" or parts[5] != "pdf":
            raise APIError(404, "not_found", "This PDF revision does not exist.")
        asset_id, revision = parts[2], parts[4]
        asset = await self._first(
            "SELECT a.*,b.title,b.status FROM assets a JOIN books b ON b.id=a.book_id WHERE a.id=?",
            asset_id,
        )
        if not asset or not asset["verified"] or asset["status"] == "withdrawn":
            raise APIError(404, "asset_not_found", "This PDF does not exist.")
        if asset["revision"] != revision:
            raise APIError(410, "revision_unavailable", "This PDF revision is no longer available. Refresh the book details.")
        hosts = {item.strip().lower().rstrip(".") for item in str(getattr(
            self.env, "APPAMADA_ASSET_HOSTS", "dhammadownload.com,www.dhammadownload.com"
        )).split(",") if item.strip()}
        for row in await self._all("SELECT hostname FROM external_hosts WHERE approved=1"):
            hosts.add(str(row["hostname"]).lower().rstrip("."))
        source_url = str(asset["final_url"])
        if not _host_allowed(urllib.parse.urlsplit(source_url).hostname or "", hosts):
            raise APIError(502, "unapproved_asset_host", "The PDF source host has not been approved for delivery.")

        etag = f'"{revision}"'
        incoming_range = request.headers.get("Range")
        if_range = request.headers.get("If-Range")
        byte_range = None
        if incoming_range and (not if_range or if_range == etag):
            try:
                byte_range = _byte_range(str(incoming_range), asset["byte_length"])
            except ValueError as error:
                raise APIError(416, "invalid_range", "This byte range is outside the available PDF.", {
                    "Content-Range": f"bytes */{asset['byte_length'] or 0}"
                }) from error
        if request.headers.get("If-None-Match") == etag and not incoming_range:
            headers = dict(cors)
            headers.update({"ETag": etag, "X-Book-Revision": revision})
            return JSResponse.new(None, to_js({"status": 304, "headers": headers}))

        request_headers = {"User-Agent": "AppamadaCatalogAPI/1.0"}
        if byte_range:
            request_headers["Range"] = f"bytes={byte_range[0]}-{byte_range[1]}"
        upstream = await self._redirected_fetch(source_url, request_headers, hosts, "GET")
        upstream_status = int(upstream.status)
        if upstream_status >= 400:
            status = 502 if upstream_status < 500 else 503
            code = "upstream_rejected" if status == 502 else "upstream_unavailable"
            message = "The PDF source rejected this request." if status == 502 else "The PDF source is temporarily unavailable. Try again later."
            raise APIError(status, code, message)

        source_etag = upstream.headers.get("ETag")
        source_modified = upstream.headers.get("Last-Modified")
        if asset["etag"] and source_etag and asset["etag"] != str(source_etag):
            raise APIError(410, "revision_unavailable", "The source PDF changed. Refresh the book details for its current revision.")
        if asset["last_modified"] and source_modified and asset["last_modified"] != str(source_modified):
            raise APIError(410, "revision_unavailable", "The source PDF changed. Refresh the book details for its current revision.")
        validator_matches = bool(asset["etag"] and source_etag == asset["etag"]) or bool(
            asset["last_modified"] and source_modified == asset["last_modified"]
        )
        if not validator_matches:
            raise APIError(503, "source_unverifiable", "The source no longer returns a matching validator. Reindex this PDF before serving it.")

        length = asset["byte_length"]
        status = 206 if byte_range else 200
        headers = dict(cors)
        headers.update({
            "Content-Type": "application/pdf", "Accept-Ranges": "bytes", "ETag": etag,
            "X-Book-Revision": revision,
            "Content-Disposition": _content_disposition(
                _safe_filename(source_url, asset["title"], asset_id),
                "1" in urllib.parse.parse_qs(query_string).get("download", []),
            ),
            "Cache-Control": "private, no-cache",
        })
        if byte_range:
            expected = f"bytes {byte_range[0]}-{byte_range[1]}/{length}"
            if upstream_status != 206 or str(upstream.headers.get("Content-Range") or "") != expected:
                raise APIError(502, "invalid_upstream_range", "The PDF source returned an invalid byte range.")
            headers["Content-Range"] = expected
            headers["Content-Length"] = str(byte_range[1] - byte_range[0] + 1)
        elif length is not None:
            source_length = upstream.headers.get("Content-Length")
            if source_length and str(source_length).isdigit() and int(source_length) != int(length):
                raise APIError(410, "revision_unavailable", "The source PDF changed. Refresh the book details for its current revision.")
            headers["Content-Length"] = str(length)
        response_headers = Headers.new()
        for key, value in headers.items():
            response_headers.set(key, str(value))
        options = Object.new()
        options.status = status
        options.headers = response_headers
        body = None if method == "HEAD" else upstream.body
        return JSResponse.new(body, options)
