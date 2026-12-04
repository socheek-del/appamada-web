CREATE TABLE books (
    id TEXT PRIMARY KEY,
    stable_key TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    author TEXT,
    language TEXT NOT NULL CHECK(language IN ('my','en','unknown')),
    status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('published','withdrawn')),
    source_page TEXT NOT NULL,
    missing_complete_runs INTEGER NOT NULL DEFAULT 0,
    first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE assets (
    id TEXT PRIMARY KEY,
    stable_key TEXT NOT NULL UNIQUE,
    book_id TEXT NOT NULL REFERENCES books(id),
    label TEXT,
    part_order INTEGER NOT NULL DEFAULT 0,
    source_url TEXT NOT NULL,
    final_url TEXT NOT NULL,
    byte_length INTEGER,
    etag TEXT,
    last_modified TEXT,
    revision TEXT NOT NULL,
    digest TEXT NOT NULL,
    digest_verified INTEGER NOT NULL DEFAULT 0,
    verified INTEGER NOT NULL DEFAULT 0,
    first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX assets_book_order ON assets(book_id, part_order, id);
CREATE TABLE observations (
    source_page TEXT NOT NULL,
    original_label TEXT NOT NULL,
    asset_id TEXT NOT NULL REFERENCES assets(id),
    first_seen_run TEXT NOT NULL,
    last_seen_run TEXT NOT NULL,
    PRIMARY KEY(source_page, original_label, asset_id)
);
CREATE TABLE crawl_runs (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL CHECK(status IN ('running','complete','partial','interrupted')),
    seeds_json TEXT NOT NULL,
    started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TEXT,
    pages_completed INTEGER NOT NULL DEFAULT 0,
    pdf_candidates INTEGER NOT NULL DEFAULT 0,
    indexed_assets INTEGER NOT NULL DEFAULT 0,
    duplicate_links INTEGER NOT NULL DEFAULT 0,
    unresolved_urls INTEGER NOT NULL DEFAULT 0,
    failed_urls INTEGER NOT NULL DEFAULT 0,
    coverage_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE frontier (
    run_id TEXT NOT NULL REFERENCES crawl_runs(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    language TEXT NOT NULL DEFAULT 'unknown',
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','in_progress','visited','failed','blocked')),
    attempts INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    next_attempt_at TEXT,
    PRIMARY KEY(run_id, url)
);
CREATE INDEX frontier_ready ON frontier(run_id, status, url);
CREATE TABLE url_aliases (
    canonical_url TEXT PRIMARY KEY,
    asset_id TEXT NOT NULL REFERENCES assets(id),
    final_url TEXT NOT NULL
);
CREATE TABLE external_hosts (
    hostname TEXT PRIMARY KEY,
    first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    candidate_count INTEGER NOT NULL DEFAULT 1,
    verified_count INTEGER NOT NULL DEFAULT 0,
    approved INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE book_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id TEXT NOT NULL REFERENCES books(id),
    asset_id TEXT REFERENCES assets(id),
    revision TEXT,
    issue TEXT NOT NULL CHECK(issue IN ('broken-file','wrong-volume','missing-pages')),
    message TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE catalog_snapshots (
    id TEXT PRIMARY KEY,
    query TEXT NOT NULL,
    items_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX reports_created_at ON book_reports(created_at);
CREATE TABLE source_pages (
    url TEXT PRIMARY KEY,
    final_url TEXT NOT NULL,
    page_title TEXT NOT NULL,
    language TEXT NOT NULL DEFAULT 'unknown',
    etag TEXT,
    last_modified TEXT,
    content_hash TEXT NOT NULL,
    links_json TEXT NOT NULL,
    last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
