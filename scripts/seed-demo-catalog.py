#!/usr/bin/env python3
"""Create a local browser-acceptance catalog backed by fixtures/api/sample.pdf."""

from __future__ import annotations

import argparse
import hashlib
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from catalog.db import database


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", default="data/demo.sqlite3")
    parser.add_argument("--pdf", default="fixtures/api/sample.pdf")
    parser.add_argument("--fixture-origin", default="http://127.0.0.1:8800")
    args = parser.parse_args()
    pdf_path = Path(args.pdf)
    content = pdf_path.read_bytes()
    scanned_content = Path("fixtures/api/scanned.pdf").read_bytes()
    with database(args.db) as db:
        db.execute("DELETE FROM book_reports")
        db.execute("DELETE FROM observations")
        db.execute("DELETE FROM assets")
        db.execute("DELETE FROM book_variants")
        db.execute("DELETE FROM books")
        db.execute("DELETE FROM catalog_snapshots")
        for number in range(120):
            book_id = f"demo-{number:03d}"
            title = f"Dhamma Book {number:03d}"
            author = "Teacher Beyond the First Page" if number == 115 else None
            db.execute("INSERT INTO books(id,stable_key,title,author,language,source_page) VALUES(?,?,?,?,?,?)",
                       (book_id, book_id, title, author, "en", "https://www.dhammadownload.com/demo/"))
            if number == 115:
                db.execute("INSERT INTO book_variants(book_id,variant) VALUES(?,?)", (book_id, "Later Catalog Spelling"))
        db.execute("INSERT INTO books(id,stable_key,title,language,source_page) VALUES(?,?,?,?,?)",
                   ("demo-myanmar", "demo-myanmar", "မြန်မာဘာသာဖြင့် ဖတ်ရှုရန် စာအုပ်", "my", "https://www.dhammadownload.com/eBook-Myanmar.htm"))
        db.execute("INSERT INTO books(id,stable_key,title,language,source_page) VALUES(?,?,?,?,?)",
                   ("demo-multipart", "demo-multipart", "The Long Meditation Practice Guide", "en", "https://www.dhammadownload.com/demo/"))
        for asset_id, book_id, label, order in (("demo-part-one", "demo-multipart", "Part 1", 1),
                                                ("demo-part-two", "demo-multipart", "Part 2", 2),
                                                ("demo-myanmar-pdf", "demo-myanmar", None, 0)):
            asset_content = scanned_content if asset_id == "demo-myanmar-pdf" else content
            digest = hashlib.sha256(asset_content).hexdigest()
            filename = "scanned.pdf" if asset_id == "demo-myanmar-pdf" else "sample.pdf"
            url = f"{args.fixture_origin.rstrip('/')}/{filename}"
            db.execute("INSERT INTO assets(id,stable_key,book_id,label,part_order,source_url,final_url,byte_length,etag,revision,digest,digest_verified,verified) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1)",
                       (asset_id, asset_id, book_id, label, order, url, url, len(asset_content), '"demo-v1"', "demo-v1", digest, 1))
    print(f"Seeded 122 demo books into {args.db}")


if __name__ == "__main__":
    main()
